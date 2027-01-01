import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import type * as WebpDecodeModule from '@jsquash/webp/decode';
import type * as WebpEncodeModule from '@jsquash/webp/encode';

import type {
  EmscriptenCodecKind,
  ProcessorWorkerApi,
  WasmInitializer,
} from '../../src/client/media/worker-types.ts';
import { createProcessorApi } from '../../src/client/media/workers/processor.ts';

const requireFromHere = createRequire(import.meta.url);

// 最小 31 字节 WASM SIMD 探测模块（与 wasm-feature-detect simd() 等价，避免直接耦合其内部实现）
const WASM_SIMD_PROBE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b, 0x03,
  0x02, 0x01, 0x00, 0x0a, 0x0a, 0x01, 0x08, 0x00, 0x41, 0x00, 0xfd, 0x0f, 0xfd, 0x62, 0x0b,
]);

class NodeImageDataPolyfill {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly colorSpace: PredefinedColorSpace = 'srgb';

  constructor(dataOrWidth: Uint8ClampedArray | number, widthOrHeight: number, height?: number) {
    if (typeof dataOrWidth === 'number') {
      this.width = dataOrWidth;
      this.height = widthOrHeight;
      this.data = new Uint8ClampedArray(this.width * this.height * 4);
    } else {
      this.data = dataOrWidth;
      this.width = widthOrHeight;
      this.height = height ?? Math.floor(dataOrWidth.byteLength / (widthOrHeight * 4));
    }
  }
}

const ensureNodeImageDataGlobal = (): void => {
  if (typeof globalThis.ImageData === 'undefined') {
    Object.defineProperty(globalThis, 'ImageData', {
      value: NodeImageDataPolyfill,
      configurable: true,
      writable: true,
    });
  }
};

const compiledModuleCache = new Map<string, Promise<WebAssembly.Module>>();

const loadCompiledWasm = (specifier: string): Promise<WebAssembly.Module> => {
  let cached = compiledModuleCache.get(specifier);
  if (cached === undefined) {
    cached = (async () => {
      const wasmPath = requireFromHere.resolve(specifier);
      const bytes = await readFile(wasmPath);
      return WebAssembly.compile(bytes);
    })();
    compiledModuleCache.set(specifier, cached);
  }
  return cached;
};

const getEmscriptenWasmSpecifiers = (): Record<EmscriptenCodecKind, string> => ({
  'webp-encode': WebAssembly.validate(WASM_SIMD_PROBE)
    ? '@jsquash/webp/codec/enc/webp_enc_simd.wasm'
    : '@jsquash/webp/codec/enc/webp_enc.wasm',
  'webp-decode': '@jsquash/webp/codec/dec/webp_dec.wasm',
  'jpeg-decode': '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm',
});

const createNodeWasmInitializer = (): WasmInitializer => {
  ensureNodeImageDataGlobal();
  const specifiers = getEmscriptenWasmSpecifiers();

  return {
    initEmscriptenCodec: async (codec) => {
      const wasmModule = await loadCompiledWasm(specifiers[codec]);
      return {
        instantiateWasm: (imports, successCallback) => {
          const instance = new WebAssembly.Instance(wasmModule, imports);
          successCallback(instance);
          return instance.exports;
        },
      };
    },
    initPngCodec: async () => loadCompiledWasm('@jsquash/png/codec/pkg/squoosh_png_bg.wasm'),
  };
};

let sharedNodeProcessor: ProcessorWorkerApi | null = null;
let sharedWebpEncodeReady: Promise<typeof WebpEncodeModule> | null = null;
let sharedWebpDecodeReady: Promise<typeof WebpDecodeModule> | null = null;

export const getNodeTestProcessor = (): ProcessorWorkerApi => {
  sharedNodeProcessor ??= createProcessorApi({
    initWasm: createNodeWasmInitializer(),
  });
  return sharedNodeProcessor;
};

const toEmscriptenOpts = (
  opts: Awaited<ReturnType<NonNullable<WasmInitializer['initEmscriptenCodec']>>>,
): Record<string, unknown> | undefined => {
  if (opts === undefined) {
    return undefined;
  }
  return {
    ...(opts.locateFile !== undefined ? { locateFile: opts.locateFile } : {}),
    ...(opts.instantiateWasm !== undefined ? { instantiateWasm: opts.instantiateWasm } : {}),
  };
};

export const encodeNodeTestWebp = async (
  imageData: ImageData,
  quality: number,
): Promise<Uint8Array> => {
  const initializer = createNodeWasmInitializer();
  sharedWebpEncodeReady ??= (async () => {
    const mod = await import('@jsquash/webp/encode');
    const opts = toEmscriptenOpts(await initializer.initEmscriptenCodec?.('webp-encode'));
    if (opts !== undefined) {
      await mod.init(opts);
    }
    return mod;
  })();
  const mod = await sharedWebpEncodeReady;
  return new Uint8Array(await mod.default(imageData, { quality }));
};

export const decodeNodeTestWebp = async (bytes: Uint8Array): Promise<ImageData> => {
  const initializer = createNodeWasmInitializer();
  sharedWebpDecodeReady ??= (async () => {
    const mod = await import('@jsquash/webp/decode');
    const opts = toEmscriptenOpts(await initializer.initEmscriptenCodec?.('webp-decode'));
    if (opts !== undefined) {
      await mod.init(opts);
    }
    return mod;
  })();
  const mod = await sharedWebpDecodeReady;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return mod.default(copy.buffer);
};

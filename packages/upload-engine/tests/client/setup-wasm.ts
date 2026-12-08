import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import type {
  EmscriptenCodecKind,
  ProcessorWorkerApi,
  WasmInitializer,
} from '../../src/client/worker-types.ts';
import { createProcessorApi } from '../../src/client/workers/processor.ts';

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

const getEmscriptenWasmSpecifiers = (): Readonly<Record<EmscriptenCodecKind, string>> => ({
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

export const getNodeTestProcessor = (): ProcessorWorkerApi => {
  sharedNodeProcessor ??= createProcessorApi({
    initWasm: createNodeWasmInitializer(),
  });
  return sharedNodeProcessor;
};

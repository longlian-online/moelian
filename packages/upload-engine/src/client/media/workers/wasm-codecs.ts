import type * as JpegDecodeModule from '@jsquash/jpeg/decode';
import type * as PngDecodeModule from '@jsquash/png/decode';
import type * as WebpDecodeModule from '@jsquash/webp/decode';
import type * as WebpEncodeModule from '@jsquash/webp/encode';

import { toExactArrayBuffer } from '../../shared/bytes.ts';
import type {
  EmscriptenCodecInitOptions,
  EmscriptenCodecKind,
  WasmInitializer,
} from '../worker-types.ts';

interface EmscriptenInitModule {
  init: (moduleOptionOverrides?: Record<string, unknown>) => Promise<unknown>;
}

export interface CodecLoader {
  encodeWebp: (imageData: ImageData, quality: number) => Promise<Uint8Array>;
  decodeWebp: (bytes: Uint8Array) => Promise<ImageData>;
  decodeJpeg: (bytes: Uint8Array) => Promise<ImageData>;
  decodePng: (bytes: Uint8Array) => Promise<ImageData>;
}

// 规避上游 @jsquash d.ts 将 successCallback 误标为 WebAssembly.Module（运行期实传 Instance）。
const toEmscriptenModuleOpts = (
  opts: EmscriptenCodecInitOptions | undefined,
): Record<string, unknown> | undefined => {
  if (opts === undefined) {
    return undefined;
  }
  return {
    ...(opts.locateFile !== undefined ? { locateFile: opts.locateFile } : {}),
    ...(opts.instantiateWasm !== undefined ? { instantiateWasm: opts.instantiateWasm } : {}),
  };
};

export const createLazyCodecLoader = (initWasm?: WasmInitializer): CodecLoader => {
  const createEmscriptenLoader = <TModule extends EmscriptenInitModule>(
    codec: EmscriptenCodecKind,
    importer: () => Promise<TModule>,
  ): (() => Promise<TModule>) => {
    let pending: Promise<TModule> | null = null;
    return () => {
      pending ??= (async () => {
        const mod = await importer();
        const opts = toEmscriptenModuleOpts(await initWasm?.initEmscriptenCodec?.(codec));
        if (opts !== undefined) {
          await mod.init(opts);
        }
        return mod;
      })().catch((error: unknown) => {
        pending = null;
        throw error;
      });
      return pending;
    };
  };

  const getWebpEncode = createEmscriptenLoader<typeof WebpEncodeModule>(
    'webp-encode',
    () => import('@jsquash/webp/encode'),
  );
  const getWebpDecode = createEmscriptenLoader<typeof WebpDecodeModule>(
    'webp-decode',
    () => import('@jsquash/webp/decode'),
  );
  const getJpegDecode = createEmscriptenLoader<typeof JpegDecodeModule>(
    'jpeg-decode',
    () => import('@jsquash/jpeg/decode'),
  );

  // @jsquash/png 为 wasm-bindgen 模块，init 仅接收 URL/BufferSource/Module，绝不传 Emscripten 对象。
  let pngDecodeReady: Promise<typeof PngDecodeModule> | null = null;
  const getPngDecode = (): Promise<typeof PngDecodeModule> => {
    pngDecodeReady ??= (async () => {
      const mod = await import('@jsquash/png/decode');
      const initInput = await initWasm?.initPngCodec?.();
      await mod.init(initInput);
      return mod;
    })().catch((error: unknown) => {
      pngDecodeReady = null;
      throw error;
    });
    return pngDecodeReady;
  };

  return {
    encodeWebp: async (imageData, quality) => {
      const mod = await getWebpEncode();
      const buffer = await mod.default(imageData, { quality });
      return new Uint8Array(buffer);
    },
    decodeWebp: async (bytes) => {
      const mod = await getWebpDecode();
      return mod.default(toExactArrayBuffer(bytes));
    },
    decodeJpeg: async (bytes) => {
      const mod = await getJpegDecode();
      return mod.default(toExactArrayBuffer(bytes));
    },
    decodePng: async (bytes) => {
      const mod = await getPngDecode();
      return mod.default(toExactArrayBuffer(bytes));
    },
  };
};

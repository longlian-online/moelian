import type * as JpegDecodeModule from '@jsquash/jpeg/decode';
import type * as PngDecodeModule from '@jsquash/png/decode';
import type * as WebpDecodeModule from '@jsquash/webp/decode';
import type * as WebpEncodeModule from '@jsquash/webp/encode';
import { fileTypeFromBuffer } from 'file-type';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { MangaAllowedExt, SingleAssetAllowedExt } from '@moelian/contracts/common';

import { probeImageDimensions } from '../../core/image-dimensions.ts';
import { isAllowedMangaExt, isAllowedSingleAssetExt } from '../../core/key-layout.ts';
import { resolveImageContentType, WEBP_CONTENT_TYPE } from '../../core/mime.ts';
import type {
  EmscriptenCodecInitOptions,
  EmscriptenCodecKind,
  ProcessImageRequest,
  ProcessImageResult,
  ProcessImageSlice,
  WasmInitializer,
} from '../worker-types.ts';

const WEBP_QUALITY = 90;
const RGBA_CHANNELS = 4;

const toExactArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
};

const createImageDataSafe = (
  data: Uint8ClampedArray<ArrayBuffer>,
  width: number,
  height: number,
): ImageData => {
  if (typeof ImageData === 'function') {
    return new ImageData(data, width, height);
  }
  return { data, width, height, colorSpace: 'srgb' };
};

const isBrowserFastPathAvailable = (): boolean =>
  typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function';

const decodeViaOffscreenCanvas = async (
  bytes: Uint8Array,
  mimeType: string,
): Promise<ImageData> => {
  const blob = new Blob([toExactArrayBuffer(bytes)], { type: mimeType });
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('OffscreenCanvas 2D 上下文不可用');
    }
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
};

// 上游 @jsquash Emscripten d.ts 将 successCallback 误标为 WebAssembly.Module，实际运行期传入 Instance。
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

interface EmscriptenInitModule {
  readonly init: (moduleOptionOverrides?: Record<string, unknown>) => Promise<unknown>;
}

interface CodecLoader {
  readonly encodeWebp: (imageData: ImageData, quality: number) => Promise<Uint8Array>;
  readonly decodeWebp: (bytes: Uint8Array) => Promise<ImageData>;
  readonly decodeJpeg: (bytes: Uint8Array) => Promise<ImageData>;
  readonly decodePng: (bytes: Uint8Array) => Promise<ImageData>;
}

const createLazyCodecLoader = (initWasm?: WasmInitializer): CodecLoader => {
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

  // @jsquash/png 为 wasm-bindgen 模块，init 仅接收 URL/BufferSource/Module，绝不传 Emscripten locateFile 对象。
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

const isExtAllowedForScope = (
  ext: string,
  scope: ProcessImageRequest['scope'],
): ext is MangaAllowedExt | SingleAssetAllowedExt =>
  scope === 'single-asset' ? isAllowedSingleAssetExt(ext) : isAllowedMangaExt(ext);

const assertOutputSize = (byteLength: number, maxOutputBytes: number, fileName: string): void => {
  if (byteLength <= 0) {
    throw new Error(`图片输出为空：${fileName}`);
  }
  if (byteLength > maxOutputBytes) {
    throw new Error(`图片 ${fileName} 输出体积超出允许上限`);
  }
};

const buildOriginalImageResult = (
  request: ProcessImageRequest,
  ext: MangaAllowedExt | SingleAssetAllowedExt,
  mimeType: string,
  width: number,
  height: number,
): ProcessImageResult => {
  assertOutputSize(request.bytes.byteLength, request.maxOutputBytes, request.fileName);
  return {
    slices: [
      {
        bytes: request.bytes,
        ext,
        mimeType,
        width,
        height,
        usedOriginal: true,
      },
    ],
    originalWidth: width,
    originalHeight: height,
  };
};

const sliceLongStripRgba = (imageData: ImageData, maxSliceHeight: number): Array<ImageData> => {
  const { width, height, data } = imageData;
  const rowBytes = width * RGBA_CHANNELS;
  const slices: Array<ImageData> = [];

  for (let startY = 0; startY < height; startY += maxSliceHeight) {
    const sliceHeight = Math.min(maxSliceHeight, height - startY);
    const startOffset = startY * rowBytes;
    const sliceLength = sliceHeight * rowBytes;
    const sliceCopy = new Uint8ClampedArray(sliceLength);
    sliceCopy.set(data.subarray(startOffset, startOffset + sliceLength));
    slices.push(createImageDataSafe(sliceCopy, width, sliceHeight));
  }

  return slices;
};

export interface ImageProcessor {
  readonly processImage: (request: ProcessImageRequest) => Promise<ProcessImageResult>;
}

export const createImageProcessor = (initWasm?: WasmInitializer): ImageProcessor => {
  const codecs = createLazyCodecLoader(initWasm);

  const decodeCpuImageData = async (
    bytes: Uint8Array,
    detectedExt: string,
  ): Promise<ImageData | null> => {
    switch (detectedExt) {
      case 'png':
        return codecs.decodePng(bytes);
      case 'jpg':
      case 'jpeg':
        return codecs.decodeJpeg(bytes);
      case 'webp':
        return codecs.decodeWebp(bytes);
      default:
        return null;
    }
  };

  const processImage = async (request: ProcessImageRequest): Promise<ProcessImageResult> => {
    if (request.bytes.byteLength <= 0) {
      throw new Error(`图片文件为空：${request.fileName}`);
    }

    const detected = await fileTypeFromBuffer(request.bytes);
    const detectedExt = detected?.ext.toLowerCase() ?? '';
    if (!isExtAllowedForScope(detectedExt, request.scope)) {
      throw new Error(`文件 ${request.fileName} 魔数校验未通过或格式不受支持`);
    }
    const detectedMime = resolveImageContentType(detectedExt);
    const probed = probeImageDimensions(request.bytes);

    if (probed !== null && probed.width > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE) {
      throw new Error(
        `图片 ${request.fileName} 宽度（${probed.width}px）超过单页上限 ${UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE}px`,
      );
    }

    const needsSlicing =
      request.allowSlicing &&
      probed !== null &&
      probed.height > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE;

    // 显式关闭转码或已是合规单页 WebP 时跳过二次有损重编码。
    if (!request.encodeWebp || (detectedExt === 'webp' && !needsSlicing)) {
      return buildOriginalImageResult(
        request,
        detectedExt,
        detectedMime,
        probed?.width ?? 0,
        probed?.height ?? 0,
      );
    }

    const canFastPath =
      isBrowserFastPathAvailable() &&
      probed !== null &&
      probed.width <= UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE &&
      probed.height <= UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE &&
      probed.width * probed.height <= UPLOAD_LIMITS.MAX_IMAGE_FAST_PATH_PIXELS;

    let decodedImage: ImageData | null = null;
    if (canFastPath) {
      try {
        decodedImage = await decodeViaOffscreenCanvas(request.bytes, detectedMime);
      } catch {
        decodedImage = null;
      }
    }

    decodedImage ??= await decodeCpuImageData(request.bytes, detectedExt);

    if (decodedImage === null) {
      if (needsSlicing) {
        throw new Error(
          `超长图片 ${request.fileName} 格式（${detectedExt}）不支持切片转码，请先转为 PNG/JPEG/WebP 后重试`,
        );
      }
      return buildOriginalImageResult(
        request,
        detectedExt,
        detectedMime,
        probed?.width ?? 0,
        probed?.height ?? 0,
      );
    }

    if (decodedImage.width > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE) {
      throw new Error(
        `图片 ${request.fileName} 宽度（${decodedImage.width}px）超过单页上限 ${UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE}px`,
      );
    }

    if (request.allowSlicing && decodedImage.height > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE) {
      const rgbaSlices = sliceLongStripRgba(
        decodedImage,
        UPLOAD_LIMITS.MAX_LONG_STRIP_SLICE_HEIGHT,
      );
      const outputSlices: Array<ProcessImageSlice> = [];
      for (const slice of rgbaSlices) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 逐段串行编码控制超长条漫峰值内存
        const webpBytes = await codecs.encodeWebp(slice, WEBP_QUALITY);
        assertOutputSize(webpBytes.byteLength, request.maxOutputBytes, request.fileName);
        outputSlices.push({
          bytes: webpBytes,
          ext: 'webp',
          mimeType: WEBP_CONTENT_TYPE,
          width: slice.width,
          height: slice.height,
          usedOriginal: false,
        });
      }
      return {
        slices: outputSlices,
        originalWidth: decodedImage.width,
        originalHeight: decodedImage.height,
      };
    }

    const webpBytes = await codecs.encodeWebp(decodedImage, WEBP_QUALITY);
    if (webpBytes.byteLength >= request.bytes.byteLength) {
      return buildOriginalImageResult(
        request,
        detectedExt,
        detectedMime,
        decodedImage.width,
        decodedImage.height,
      );
    }

    assertOutputSize(webpBytes.byteLength, request.maxOutputBytes, request.fileName);
    return {
      slices: [
        {
          bytes: webpBytes,
          ext: 'webp',
          mimeType: WEBP_CONTENT_TYPE,
          width: decodedImage.width,
          height: decodedImage.height,
          usedOriginal: false,
        },
      ],
      originalWidth: decodedImage.width,
      originalHeight: decodedImage.height,
    };
  };

  return { processImage };
};

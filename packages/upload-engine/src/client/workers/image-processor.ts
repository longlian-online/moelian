/**
 * Worker 图片预处理管线：魔数验证、合规 WebP 直通、OffscreenCanvas 快路径、CPU WASM 解码与超长条漫切片。
 * 按需懒加载 @jsquash WebP/JPEG/PNG 编解码器，统一输出满足各场景策略与体积上限的切片结果。
 */

import type * as JpegDecodeModule from '@jsquash/jpeg/decode';
import type * as PngDecodeModule from '@jsquash/png/decode';
import type * as WebpDecodeModule from '@jsquash/webp/decode';
import type * as WebpEncodeModule from '@jsquash/webp/encode';

import { IMAGE_COMPRESSION_PROFILES, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type {
  MangaAllowedExt,
  NovelImageAllowedExt,
  SingleAssetAllowedExt,
  UploadEngineCompressionProfileKey,
} from '@moelian/contracts/common';

import { detectBufferMagic } from '../../core/file-magic.ts';
import {
  inspectWebpPassThrough,
  normalizePixelCropArea,
  normalizeRightAngleRotation,
  resolveImageResizeTarget,
} from '../../core/image-compression.ts';
import { probeImageDimensions } from '../../core/image-dimensions.ts';
import {
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
} from '../../core/key-layout.ts';
import { resolveImageContentType, WEBP_CONTENT_TYPE } from '../../core/mime.ts';
import type {
  EmscriptenCodecInitOptions,
  EmscriptenCodecKind,
  ImageCropTransform,
  ProcessImageRequest,
  ProcessImageResult,
  ProcessImageSlice,
  WasmInitializer,
} from '../worker-types.ts';
import {
  extractRotatedCropRgba,
  resizeRgbaImageData,
  resizeRgbaSlice,
  resolveRotatedDimensions,
  toExactArrayBuffer,
} from './rgba-transform.ts';

/** 检测当前 Worker 运行时是否同时具备 createImageBitmap 与 OffscreenCanvas 快路径能力。 */
const isBrowserFastPathAvailable = (): boolean =>
  typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function';

class ImageWidthLimitError extends Error {}

class FastPathExceededError extends Error {
  readonly width: number;
  readonly height: number;

  constructor(width: number, height: number) {
    super('图片尺寸超出浏览器快路径上限');
    this.width = width;
    this.height = height;
  }
}

/** 校验图片宽度未超过画布单边安全上限（16,383px），超宽直接抛出阻断错误。 */
const assertWithinCanvasWidth = (width: number, fileName: string): void => {
  if (width > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE) {
    throw new ImageWidthLimitError(
      `图片 ${fileName} 宽度（${width}px）超过单页上限 ${UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE}px`,
    );
  }
};

interface FastPathDecodeResult {
  imageData: ImageData;
  originalWidth: number;
  originalHeight: number;
  resized: boolean;
}

/**
 * 通过浏览器原生 createImageBitmap + OffscreenCanvas 一步完成解码、旋转裁切与高质量缩放。
 * 超出画布单边或快路径像素上限时抛出 FastPathExceededError，交由外层回落 CPU WASM 管线。
 */
const decodeAndTransformViaOffscreenCanvas = async (
  bytes: Uint8Array,
  mimeType: string,
  fileName: string,
  profile: UploadEngineCompressionProfileKey,
  transform?: ImageCropTransform,
): Promise<FastPathDecodeResult> => {
  const blob = new Blob([toExactArrayBuffer(bytes)], { type: mimeType });
  const bitmap = await createImageBitmap(blob);
  try {
    const srcW = bitmap.width;
    const srcH = bitmap.height;
    if (srcW <= 0 || srcH <= 0) {
      throw new Error(`图片 ${fileName} 解码尺寸无效`);
    }
    assertWithinCanvasWidth(srcW, fileName);

    if (
      srcW > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE ||
      srcH > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE ||
      srcW * srcH > UPLOAD_LIMITS.MAX_IMAGE_FAST_PATH_PIXELS
    ) {
      throw new FastPathExceededError(srcW, srcH);
    }

    const rotation = transform !== undefined ? normalizeRightAngleRotation(transform.rotation) : 0;
    const rotated = resolveRotatedDimensions(srcW, srcH, rotation);
    const crop =
      transform !== undefined
        ? normalizePixelCropArea(transform.crop, rotated.width, rotated.height)
        : { x: 0, y: 0, width: srcW, height: srcH };
    const target = resolveImageResizeTarget(crop.width, crop.height, profile);

    const canvas = new OffscreenCanvas(target.width, target.height);
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('OffscreenCanvas 2D 上下文不可用');
    }
    if (target.resized) {
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
    }

    if (rotation === 0) {
      context.drawImage(
        bitmap,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        target.width,
        target.height,
      );
    } else {
      // 单次仿射变换直接把旋转裁切结果绘制到目标尺寸画布，避免分配全分辨率中间旋转画布。
      const radians = (rotation * Math.PI) / 180;
      context.scale(target.width / crop.width, target.height / crop.height);
      context.translate(-crop.x, -crop.y);
      context.translate(rotated.width / 2, rotated.height / 2);
      context.rotate(radians);
      context.translate(-srcW / 2, -srcH / 2);
      context.drawImage(bitmap, 0, 0);
    }

    return {
      imageData: context.getImageData(0, 0, target.width, target.height),
      originalWidth: srcW,
      originalHeight: srcH,
      resized: target.resized,
    };
  } finally {
    bitmap.close();
  }
};

/**
 * 将自定义 Emscripten 初始化选项转为普通对象以规避上游 @jsquash d.ts 类型偏差。
 * 上游声明将 successCallback 误标为 WebAssembly.Module，运行期实际传入 Instance。
 */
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
  init: (moduleOptionOverrides?: Record<string, unknown>) => Promise<unknown>;
}

interface CodecLoader {
  encodeWebp: (imageData: ImageData, quality: number) => Promise<Uint8Array>;
  decodeWebp: (bytes: Uint8Array) => Promise<ImageData>;
  decodeJpeg: (bytes: Uint8Array) => Promise<ImageData>;
  decodePng: (bytes: Uint8Array) => Promise<ImageData>;
}

/**
 * 创建按需懒加载且带单例缓存的 @jsquash WASM 编解码器集合，初始化失败自动清除挂起态允许重试。
 * 区分 Emscripten 模块（webp/jpeg）与 wasm-bindgen 模块（png）各自的初始化协议。
 */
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

/** 判断魔数识别出的图片扩展名在当前作用域（single-asset / novel-image / manga）内是否合法。 */
const isExtAllowedForScope = (
  ext: string,
  scope: ProcessImageRequest['scope'],
): ext is MangaAllowedExt | NovelImageAllowedExt | SingleAssetAllowedExt => {
  switch (scope) {
    case 'single-asset':
      return isAllowedSingleAssetExt(ext);
    case 'novel-image':
      return isAllowedNovelImageExt(ext);
    case 'manga':
      return isAllowedMangaExt(ext);
    default: {
      const exhaustive: never = scope;
      throw new RangeError(`不支持的图片作用域: ${String(exhaustive)}`);
    }
  }
};

/** 校验单张输出字节非空且不超过请求声明的最大字节上限。 */
const assertOutputSize = (byteLength: number, maxOutputBytes: number, fileName: string): void => {
  if (byteLength <= 0) {
    throw new Error(`图片输出为空：${fileName}`);
  }
  if (byteLength > maxOutputBytes) {
    throw new Error(`图片 ${fileName} 输出体积超出允许上限`);
  }
};

/** 校验体积并构造直通/回退原字节的单切片结果对象（标记 usedOriginal=true）。 */
const buildOriginalImageResult = (
  request: ProcessImageRequest,
  ext: MangaAllowedExt | NovelImageAllowedExt | SingleAssetAllowedExt,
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

export interface ImageProcessor {
  processImage: (request: ProcessImageRequest) => Promise<ProcessImageResult>;
}

/** 创建图片处理器实例，持有跨请求复用的懒加载 WASM 编解码器缓存。 */
export const createImageProcessor = (initWasm?: WasmInitializer): ImageProcessor => {
  const codecs = createLazyCodecLoader(initWasm);

  /** 按真实魔数扩展名调用对应 CPU WASM 解码器（支持 png/jpg/webp），不支持的格式返回 null。 */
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

  /**
   * 处理单张输入图片：魔数与宽度校验 → GIF/合规 WebP 直通 → OffscreenCanvas 快路径 → CPU WASM 解码缩放/切片。
   * 漫画超长条漫（> 16,383px）在 CPU 路径按 4,000px 逐段降采样并编码 WebP，控制峰值内存。
   */
  const processImage = async (request: ProcessImageRequest): Promise<ProcessImageResult> => {
    if (request.bytes.byteLength <= 0) {
      throw new Error(`图片文件为空：${request.fileName}`);
    }

    const detected = detectBufferMagic(request.bytes);
    const detectedExt = detected?.ext.toLowerCase() ?? '';
    if (!isExtAllowedForScope(detectedExt, request.scope)) {
      throw new Error(`文件 ${request.fileName} 魔数校验未通过或格式不受支持`);
    }
    const detectedMime = resolveImageContentType(detectedExt);
    const webpQuality = IMAGE_COMPRESSION_PROFILES[request.profile].webpQuality;
    const hasTransform = request.transform !== undefined;
    const allowOriginalFallback = request.allowOriginalFallback ?? true;
    let knownDims = probeImageDimensions(request.bytes);

    if (knownDims !== null) {
      assertWithinCanvasWidth(knownDims.width, request.fileName);
    }

    if (!hasTransform && detectedExt === 'gif') {
      return buildOriginalImageResult(
        request,
        detectedExt,
        detectedMime,
        knownDims?.width ?? 0,
        knownDims?.height ?? 0,
      );
    }

    if (detectedExt === 'webp') {
      const webpCheck = inspectWebpPassThrough(request.bytes, {
        profile: request.profile,
        allowAnimatedPassThrough: request.scope === 'novel-image',
        allowSlicing: request.allowSlicing,
      });
      if (webpCheck.animated) {
        if (!hasTransform && webpCheck.passThrough) {
          return buildOriginalImageResult(
            request,
            detectedExt,
            detectedMime,
            webpCheck.probed?.width ?? 0,
            webpCheck.probed?.height ?? 0,
          );
        }
        throw new Error(`图片 ${request.fileName} 为动图 WebP，当前场景仅支持静态图片`);
      }
      if (!hasTransform && webpCheck.passThrough) {
        return buildOriginalImageResult(
          request,
          detectedExt,
          detectedMime,
          webpCheck.probed?.width ?? 0,
          webpCheck.probed?.height ?? 0,
        );
      }
    }

    const canFastPath =
      isBrowserFastPathAvailable() &&
      (knownDims === null ||
        (knownDims.width <= UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE &&
          knownDims.height <= UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE &&
          knownDims.width * knownDims.height <= UPLOAD_LIMITS.MAX_IMAGE_FAST_PATH_PIXELS));

    if (canFastPath) {
      let fastResult: FastPathDecodeResult | null = null;
      try {
        fastResult = await decodeAndTransformViaOffscreenCanvas(
          request.bytes,
          detectedMime,
          request.fileName,
          request.profile,
          request.transform,
        );
      } catch (error: unknown) {
        if (error instanceof ImageWidthLimitError || error instanceof RangeError) {
          throw error;
        }
        if (error instanceof FastPathExceededError) {
          knownDims = { width: error.width, height: error.height };
        }
        fastResult = null;
      }

      if (fastResult !== null) {
        if (!hasTransform && detectedExt === 'webp' && !fastResult.resized) {
          return buildOriginalImageResult(
            request,
            detectedExt,
            detectedMime,
            fastResult.originalWidth,
            fastResult.originalHeight,
          );
        }
        const webpBytes = await codecs.encodeWebp(fastResult.imageData, webpQuality);
        if (
          allowOriginalFallback &&
          !hasTransform &&
          !fastResult.resized &&
          webpBytes.byteLength >= request.bytes.byteLength
        ) {
          return buildOriginalImageResult(
            request,
            detectedExt,
            detectedMime,
            fastResult.originalWidth,
            fastResult.originalHeight,
          );
        }
        assertOutputSize(webpBytes.byteLength, request.maxOutputBytes, request.fileName);
        return {
          slices: [
            {
              bytes: webpBytes,
              ext: 'webp',
              mimeType: WEBP_CONTENT_TYPE,
              width: fastResult.imageData.width,
              height: fastResult.imageData.height,
              usedOriginal: false,
            },
          ],
          originalWidth: fastResult.originalWidth,
          originalHeight: fastResult.originalHeight,
        };
      }
    }

    const decodedImage = await decodeCpuImageData(request.bytes, detectedExt);

    if (decodedImage === null) {
      if (hasTransform) {
        throw new Error(`图片 ${request.fileName} 格式（${detectedExt}）暂不支持本地裁剪处理`);
      }
      if (
        request.allowSlicing &&
        knownDims !== null &&
        knownDims.height > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE
      ) {
        throw new Error(
          `超长图片 ${request.fileName} 格式（${detectedExt}）不支持切片转码，请先转为 PNG/JPEG/WebP 后重试`,
        );
      }
      if (
        knownDims !== null &&
        resolveImageResizeTarget(knownDims.width, knownDims.height, request.profile).resized
      ) {
        throw new Error(
          `图片 ${request.fileName} 格式（${detectedExt}）超出尺寸上限且当前环境不支持本地缩放，请先转为 PNG/JPEG/WebP 后重试`,
        );
      }
      return buildOriginalImageResult(
        request,
        detectedExt,
        detectedMime,
        knownDims?.width ?? 0,
        knownDims?.height ?? 0,
      );
    }

    assertWithinCanvasWidth(decodedImage.width, request.fileName);

    let workingImage = decodedImage;
    if (request.transform !== undefined) {
      const rotation = normalizeRightAngleRotation(request.transform.rotation);
      const rotatedBounds = resolveRotatedDimensions(
        decodedImage.width,
        decodedImage.height,
        rotation,
      );
      const crop = normalizePixelCropArea(
        request.transform.crop,
        rotatedBounds.width,
        rotatedBounds.height,
      );
      workingImage = extractRotatedCropRgba(decodedImage, crop, rotation);
    }

    const target = resolveImageResizeTarget(
      workingImage.width,
      workingImage.height,
      request.profile,
    );

    if (
      !hasTransform &&
      request.allowSlicing &&
      target.height > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE
    ) {
      const outputSlices: Array<ProcessImageSlice> = [];
      for (
        let outStartY = 0;
        outStartY < target.height;
        outStartY += UPLOAD_LIMITS.MAX_LONG_STRIP_SLICE_HEIGHT
      ) {
        const outSliceHeight = Math.min(
          UPLOAD_LIMITS.MAX_LONG_STRIP_SLICE_HEIGHT,
          target.height - outStartY,
        );
        const slice = resizeRgbaSlice(
          workingImage,
          target.width,
          target.height,
          outStartY,
          outSliceHeight,
        );
        // oxlint-disable-next-line eslint/no-await-in-loop -- 逐段串行降采样与编码控制超长条漫峰值内存
        const webpBytes = await codecs.encodeWebp(slice, webpQuality);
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

    if (!hasTransform && detectedExt === 'webp' && !target.resized) {
      return buildOriginalImageResult(
        request,
        detectedExt,
        detectedMime,
        decodedImage.width,
        decodedImage.height,
      );
    }

    const finalImage = target.resized
      ? resizeRgbaImageData(workingImage, target.width, target.height)
      : workingImage;
    const webpBytes = await codecs.encodeWebp(finalImage, webpQuality);
    if (
      allowOriginalFallback &&
      !hasTransform &&
      !target.resized &&
      webpBytes.byteLength >= request.bytes.byteLength
    ) {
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
          width: finalImage.width,
          height: finalImage.height,
          usedOriginal: false,
        },
      ],
      originalWidth: decodedImage.width,
      originalHeight: decodedImage.height,
    };
  };

  return { processImage };
};

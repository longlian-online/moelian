import type * as JpegDecodeModule from '@jsquash/jpeg/decode';
import type * as PngDecodeModule from '@jsquash/png/decode';
import type * as WebpDecodeModule from '@jsquash/webp/decode';
import type * as WebpEncodeModule from '@jsquash/webp/encode';
import { fileTypeFromBuffer } from 'file-type';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';
import type {
  MangaAllowedExt,
  NovelImageAllowedExt,
  SingleAssetAllowedExt,
  UploadEngineCompressionProfileKey,
} from '@moelian/contracts/common';

import {
  normalizePixelCropArea,
  resolveImageResizeTarget,
  resolveProfileWebpQuality,
} from '../../core/image-compression.ts';
import type { PixelCropArea } from '../../core/image-compression.ts';
import { isAnimatedWebp, probeImageDimensions } from '../../core/image-dimensions.ts';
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

const RGBA_CHANNELS = 4;
const HORIZONTAL_BAND_MAX_SRC_ROWS = 128;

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

const normalizeRotationDegrees = (rotation = 0): number => {
  if (!Number.isFinite(rotation)) {
    return 0;
  }
  const normalized = ((rotation % 360) + 360) % 360;
  return normalized === 360 ? 0 : normalized;
};

const resolveRotatedBounds = (
  width: number,
  height: number,
  normalizedRotation: number,
): { width: number; height: number; radians: number } => {
  if (normalizedRotation === 0 || normalizedRotation === 180) {
    return { width, height, radians: (normalizedRotation * Math.PI) / 180 };
  }
  if (normalizedRotation === 90 || normalizedRotation === 270) {
    return { width: height, height: width, radians: (normalizedRotation * Math.PI) / 180 };
  }
  const radians = (normalizedRotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  return {
    width: Math.max(1, Math.round(cos * width + sin * height)),
    height: Math.max(1, Math.round(sin * width + cos * height)),
    radians,
  };
};

const resolveRequestProfile = (request: ProcessImageRequest): UploadEngineCompressionProfileKey => {
  if (request.profile !== undefined) {
    return request.profile;
  }
  switch (request.scope) {
    case 'single-asset':
      return 'workCover';
    case 'novel-image':
      return 'novelImage';
    case 'manga':
      return 'mangaPage';
    default: {
      const exhaustive: never = request.scope;
      throw new RangeError(`不支持的图片作用域: ${String(exhaustive)}`);
    }
  }
};

class ImageWidthLimitError extends Error {}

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
    assertWithinCanvasWidth(bitmap.width, fileName);

    if (transform === undefined) {
      const target = resolveImageResizeTarget(bitmap.width, bitmap.height, profile);
      const canvas = new OffscreenCanvas(target.width, target.height);
      const context = canvas.getContext('2d');
      if (context === null) {
        throw new Error('OffscreenCanvas 2D 上下文不可用');
      }
      if (target.resized) {
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
      }
      context.drawImage(bitmap, 0, 0, target.width, target.height);
      return {
        imageData: context.getImageData(0, 0, target.width, target.height),
        originalWidth: bitmap.width,
        originalHeight: bitmap.height,
        resized: target.resized,
      };
    }

    const normalizedRotation = normalizeRotationDegrees(transform.rotation);
    if (normalizedRotation === 0) {
      const crop = normalizePixelCropArea(transform.crop, bitmap.width, bitmap.height);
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
      return {
        imageData: context.getImageData(0, 0, target.width, target.height),
        originalWidth: bitmap.width,
        originalHeight: bitmap.height,
        resized: target.resized,
      };
    }

    const rotated = resolveRotatedBounds(bitmap.width, bitmap.height, normalizedRotation);
    if (
      rotated.width > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE ||
      rotated.height > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE
    ) {
      throw new Error('旋转后画布尺寸超出浏览器快路径上限');
    }

    const rotatedCanvas = new OffscreenCanvas(rotated.width, rotated.height);
    const rotatedContext = rotatedCanvas.getContext('2d');
    if (rotatedContext === null) {
      throw new Error('OffscreenCanvas 旋转画布上下文不可用');
    }
    rotatedContext.translate(rotated.width / 2, rotated.height / 2);
    rotatedContext.rotate(rotated.radians);
    rotatedContext.translate(-bitmap.width / 2, -bitmap.height / 2);
    rotatedContext.drawImage(bitmap, 0, 0);

    const crop = normalizePixelCropArea(transform.crop, rotated.width, rotated.height);
    const target = resolveImageResizeTarget(crop.width, crop.height, profile);
    const outputCanvas = new OffscreenCanvas(target.width, target.height);
    const outputContext = outputCanvas.getContext('2d');
    if (outputContext === null) {
      throw new Error('OffscreenCanvas 输出画布上下文不可用');
    }
    if (target.resized) {
      outputContext.imageSmoothingEnabled = true;
      outputContext.imageSmoothingQuality = 'high';
    }
    outputContext.drawImage(
      rotatedCanvas,
      crop.x,
      crop.y,
      crop.width,
      crop.height,
      0,
      0,
      target.width,
      target.height,
    );
    return {
      imageData: outputContext.getImageData(0, 0, target.width, target.height),
      originalWidth: bitmap.width,
      originalHeight: bitmap.height,
      resized: target.resized,
    };
  } finally {
    bitmap.close();
  }
};

const cropRgbaImageData = (source: ImageData, crop: PixelCropArea): ImageData => {
  if (
    crop.x === 0 &&
    crop.y === 0 &&
    crop.width === source.width &&
    crop.height === source.height
  ) {
    return source;
  }
  const out = new Uint8ClampedArray(crop.width * crop.height * RGBA_CHANNELS);
  const srcStride = source.width * RGBA_CHANNELS;
  const dstStride = crop.width * RGBA_CHANNELS;
  const srcXBytes = crop.x * RGBA_CHANNELS;
  for (let row = 0; row < crop.height; row += 1) {
    const srcOffset = (crop.y + row) * srcStride + srcXBytes;
    out.set(source.data.subarray(srcOffset, srcOffset + dstStride), row * dstStride);
  }
  return createImageDataSafe(out, crop.width, crop.height);
};

// CPU 旋转回退：90° 整数倍零插值精确转置，其余角度走预乘 Alpha 双线性插值。
const rotateRgbaImageData = (source: ImageData, rotation: number): ImageData => {
  const normalizedRotation = normalizeRotationDegrees(rotation);
  if (normalizedRotation === 0) {
    return source;
  }

  const srcW = source.width;
  const srcH = source.height;
  const src = source.data;

  if (normalizedRotation === 90 || normalizedRotation === 180 || normalizedRotation === 270) {
    const dstW = normalizedRotation === 180 ? srcW : srcH;
    const dstH = normalizedRotation === 180 ? srcH : srcW;
    const out = new Uint8ClampedArray(dstW * dstH * RGBA_CHANNELS);

    for (let dstY = 0; dstY < dstH; dstY += 1) {
      for (let dstX = 0; dstX < dstW; dstX += 1) {
        let sx = 0;
        let sy = 0;
        if (normalizedRotation === 90) {
          sx = dstY;
          sy = srcH - 1 - dstX;
        } else if (normalizedRotation === 180) {
          sx = srcW - 1 - dstX;
          sy = srcH - 1 - dstY;
        } else {
          sx = srcW - 1 - dstY;
          sy = dstX;
        }
        const srcPx = (sy * srcW + sx) * RGBA_CHANNELS;
        const dstPx = (dstY * dstW + dstX) * RGBA_CHANNELS;
        out[dstPx] = src[srcPx] ?? 0;
        out[dstPx + 1] = src[srcPx + 1] ?? 0;
        out[dstPx + 2] = src[srcPx + 2] ?? 0;
        out[dstPx + 3] = src[srcPx + 3] ?? 0;
      }
    }
    return createImageDataSafe(out, dstW, dstH);
  }

  const bounds = resolveRotatedBounds(srcW, srcH, normalizedRotation);
  const dstW = bounds.width;
  const dstH = bounds.height;
  const cosR = Math.cos(bounds.radians);
  const sinR = Math.sin(bounds.radians);
  const halfSrcW = srcW / 2;
  const halfSrcH = srcH / 2;
  const halfDstW = dstW / 2;
  const halfDstH = dstH / 2;
  const out = new Uint8ClampedArray(dstW * dstH * RGBA_CHANNELS);

  for (let dstY = 0; dstY < dstH; dstY += 1) {
    const cy = dstY + 0.5 - halfDstH;
    for (let dstX = 0; dstX < dstW; dstX += 1) {
      const cx = dstX + 0.5 - halfDstW;
      const sx = cx * cosR + cy * sinR + halfSrcW - 0.5;
      const sy = -cx * sinR + cy * cosR + halfSrcH - 0.5;
      if (sx < -0.5 || sy < -0.5 || sx > srcW - 0.5 || sy > srcH - 0.5) {
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;

      let pmR = 0;
      let pmG = 0;
      let pmB = 0;
      let sumA = 0;

      for (let oy = 0; oy <= 1; oy += 1) {
        const py = y0 + oy;
        if (py < 0 || py >= srcH) {
          continue;
        }
        const wy = oy === 0 ? 1 - fy : fy;
        for (let ox = 0; ox <= 1; ox += 1) {
          const px = x0 + ox;
          if (px < 0 || px >= srcW) {
            continue;
          }
          const weight = wy * (ox === 0 ? 1 - fx : fx);
          if (weight <= 0) {
            continue;
          }
          const idx = (py * srcW + px) * RGBA_CHANNELS;
          const alpha = src[idx + 3] ?? 0;
          const weightedAlpha = weight * alpha;
          pmR += (src[idx] ?? 0) * weightedAlpha;
          pmG += (src[idx + 1] ?? 0) * weightedAlpha;
          pmB += (src[idx + 2] ?? 0) * weightedAlpha;
          sumA += weightedAlpha;
        }
      }

      if (sumA <= 1e-6) {
        continue;
      }
      const dstPx = (dstY * dstW + dstX) * RGBA_CHANNELS;
      out[dstPx] = Math.round(pmR / sumA);
      out[dstPx + 1] = Math.round(pmG / sumA);
      out[dstPx + 2] = Math.round(pmB / sumA);
      out[dstPx + 3] = Math.round(sumA);
    }
  }

  return createImageDataSafe(out, dstW, dstH);
};

// 预乘 Alpha 分数覆盖区域平均降采样，按输出切片条带运行以限制超长条漫峰值内存。
const resizeRgbaSlice = (
  source: ImageData,
  targetWidth: number,
  targetHeight: number,
  outStartY: number,
  outSliceHeight: number,
): ImageData => {
  const srcW = source.width;
  const srcH = source.height;
  const src = source.data;
  const dstW = targetWidth;
  const dstH = targetHeight;

  if (dstW === srcW && dstH === srcH) {
    if (outStartY === 0 && outSliceHeight === srcH) {
      return source;
    }
    const rowBytes = srcW * RGBA_CHANNELS;
    const startOffset = outStartY * rowBytes;
    const sliceLength = outSliceHeight * rowBytes;
    const sliceCopy = new Uint8ClampedArray(sliceLength);
    sliceCopy.set(src.subarray(startOffset, startOffset + sliceLength));
    return createImageDataSafe(sliceCopy, dstW, outSliceHeight);
  }

  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  const xStartIndices = new Int32Array(dstW);
  const xEndIndices = new Int32Array(dstW);
  const xRangeStarts = new Float64Array(dstW);
  const xRangeEnds = new Float64Array(dstW);

  for (let dx = 0; dx < dstW; dx += 1) {
    const f0 = dx * scaleX;
    const f1 = Math.min(srcW, (dx + 1) * scaleX);
    const i0 = Math.min(srcW - 1, Math.floor(f0));
    const i1 = Math.max(i0, Math.min(srcW - 1, Math.ceil(f1) - 1));
    xStartIndices[dx] = i0;
    xEndIndices[dx] = i1;
    xRangeStarts[dx] = f0;
    xRangeEnds[dx] = f1;
  }

  const out = new Uint8ClampedArray(dstW * outSliceHeight * RGBA_CHANNELS);
  const batchOutRows = Math.max(
    1,
    Math.min(outSliceHeight, Math.floor(HORIZONTAL_BAND_MAX_SRC_ROWS / Math.max(1, scaleY))),
  );
  const maxBandSrcRows = Math.ceil(batchOutRows * scaleY) + 2;
  const horizontalBand = new Float32Array(maxBandSrcRows * dstW * RGBA_CHANNELS);

  for (let localY = 0; localY < outSliceHeight; localY += batchOutRows) {
    const chunkRows = Math.min(batchOutRows, outSliceHeight - localY);
    const firstGlobalY = outStartY + localY;
    const lastGlobalY = firstGlobalY + chunkRows - 1;
    const bandSyStart = Math.min(srcH - 1, Math.floor(firstGlobalY * scaleY));
    const bandSyEnd = Math.max(
      bandSyStart,
      Math.min(srcH - 1, Math.ceil(Math.min(srcH, (lastGlobalY + 1) * scaleY)) - 1),
    );

    for (let sy = bandSyStart; sy <= bandSyEnd; sy += 1) {
      const srcRowOffset = sy * srcW * RGBA_CHANNELS;
      const bandRowOffset = (sy - bandSyStart) * dstW * RGBA_CHANNELS;
      for (let dx = 0; dx < dstW; dx += 1) {
        const sx0 = xStartIndices[dx] ?? 0;
        const sx1 = xEndIndices[dx] ?? sx0;
        const f0 = xRangeStarts[dx] ?? 0;
        const f1 = xRangeEnds[dx] ?? f0 + 1;

        let pmR = 0;
        let pmG = 0;
        let pmB = 0;
        let sumA = 0;
        let sumWeight = 0;

        for (let sx = sx0; sx <= sx1; sx += 1) {
          const overlap = Math.min(sx + 1, f1) - Math.max(sx, f0);
          if (overlap <= 0) {
            continue;
          }
          const px = srcRowOffset + sx * RGBA_CHANNELS;
          const alpha = src[px + 3] ?? 0;
          const weightedAlpha = overlap * alpha;
          pmR += (src[px] ?? 0) * weightedAlpha;
          pmG += (src[px + 1] ?? 0) * weightedAlpha;
          pmB += (src[px + 2] ?? 0) * weightedAlpha;
          sumA += weightedAlpha;
          sumWeight += overlap;
        }

        const dstPx = bandRowOffset + dx * RGBA_CHANNELS;
        const invWeight = sumWeight > 0 ? 1 / sumWeight : 0;
        horizontalBand[dstPx] = pmR * invWeight;
        horizontalBand[dstPx + 1] = pmG * invWeight;
        horizontalBand[dstPx + 2] = pmB * invWeight;
        horizontalBand[dstPx + 3] = sumA * invWeight;
      }
    }

    for (let offsetRow = 0; offsetRow < chunkRows; offsetRow += 1) {
      const globalY = firstGlobalY + offsetRow;
      const fy0 = globalY * scaleY;
      const fy1 = Math.min(srcH, (globalY + 1) * scaleY);
      const sy0 = Math.min(bandSyEnd, Math.max(bandSyStart, Math.floor(fy0)));
      const sy1 = Math.max(sy0, Math.min(bandSyEnd, Math.ceil(fy1) - 1));
      const outRowOffset = (localY + offsetRow) * dstW * RGBA_CHANNELS;

      for (let dx = 0; dx < dstW; dx += 1) {
        let pmR = 0;
        let pmG = 0;
        let pmB = 0;
        let sumA = 0;
        let sumWeight = 0;

        for (let sy = sy0; sy <= sy1; sy += 1) {
          const overlap = Math.min(sy + 1, fy1) - Math.max(sy, fy0);
          if (overlap <= 0) {
            continue;
          }
          const bandPx = ((sy - bandSyStart) * dstW + dx) * RGBA_CHANNELS;
          pmR += (horizontalBand[bandPx] ?? 0) * overlap;
          pmG += (horizontalBand[bandPx + 1] ?? 0) * overlap;
          pmB += (horizontalBand[bandPx + 2] ?? 0) * overlap;
          sumA += (horizontalBand[bandPx + 3] ?? 0) * overlap;
          sumWeight += overlap;
        }

        const outPx = outRowOffset + dx * RGBA_CHANNELS;
        if (sumWeight <= 0 || sumA <= 1e-6) {
          out[outPx] = 0;
          out[outPx + 1] = 0;
          out[outPx + 2] = 0;
          out[outPx + 3] = 0;
          continue;
        }
        out[outPx] = Math.round(pmR / sumA);
        out[outPx + 1] = Math.round(pmG / sumA);
        out[outPx + 2] = Math.round(pmB / sumA);
        out[outPx + 3] = Math.round(sumA / sumWeight);
      }
    }
  }

  return createImageDataSafe(out, dstW, outSliceHeight);
};

const resizeRgbaImageData = (
  source: ImageData,
  targetWidth: number,
  targetHeight: number,
): ImageData => resizeRgbaSlice(source, targetWidth, targetHeight, 0, targetHeight);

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
  init: (moduleOptionOverrides?: Record<string, unknown>) => Promise<unknown>;
}

interface CodecLoader {
  encodeWebp: (imageData: ImageData, quality: number) => Promise<Uint8Array>;
  decodeWebp: (bytes: Uint8Array) => Promise<ImageData>;
  decodeJpeg: (bytes: Uint8Array) => Promise<ImageData>;
  decodePng: (bytes: Uint8Array) => Promise<ImageData>;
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
    const resolvedProfile = resolveRequestProfile(request);
    const webpQuality = resolveProfileWebpQuality(resolvedProfile);
    const hasTransform = request.transform !== undefined;
    const probed = probeImageDimensions(request.bytes);

    if (probed !== null) {
      assertWithinCanvasWidth(probed.width, request.fileName);
    }

    const probedTarget =
      probed !== null
        ? resolveImageResizeTarget(probed.width, probed.height, resolvedProfile)
        : null;
    const probedExceedsCanvasHeight =
      request.allowSlicing &&
      probed !== null &&
      probed.height > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE;
    const probedNeedsSlicing =
      request.allowSlicing &&
      probedTarget !== null &&
      probedTarget.height > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE;

    if (!hasTransform && (!request.encodeWebp || detectedExt === 'gif')) {
      return buildOriginalImageResult(
        request,
        detectedExt,
        detectedMime,
        probed?.width ?? 0,
        probed?.height ?? 0,
      );
    }

    if (!hasTransform && detectedExt === 'webp') {
      const animated = isAnimatedWebp(request.bytes);
      const canPassThroughStatic =
        !animated &&
        probed !== null &&
        probedTarget !== null &&
        !probedTarget.resized &&
        !probedNeedsSlicing;
      if ((animated && !probedExceedsCanvasHeight) || canPassThroughStatic) {
        return buildOriginalImageResult(
          request,
          detectedExt,
          detectedMime,
          probed?.width ?? 0,
          probed?.height ?? 0,
        );
      }
    }

    const canFastPath =
      isBrowserFastPathAvailable() &&
      probed !== null &&
      probed.width <= UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE &&
      probed.height <= UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE &&
      probed.width * probed.height <= UPLOAD_LIMITS.MAX_IMAGE_FAST_PATH_PIXELS;

    if (canFastPath) {
      let fastResult: FastPathDecodeResult | null = null;
      try {
        fastResult = await decodeAndTransformViaOffscreenCanvas(
          request.bytes,
          detectedMime,
          request.fileName,
          resolvedProfile,
          request.transform,
        );
      } catch (error: unknown) {
        if (error instanceof ImageWidthLimitError) {
          throw error;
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
      if (probedExceedsCanvasHeight) {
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

    assertWithinCanvasWidth(decodedImage.width, request.fileName);

    let workingImage = decodedImage;
    if (request.transform !== undefined) {
      const rotated = rotateRgbaImageData(decodedImage, request.transform.rotation ?? 0);
      const crop = normalizePixelCropArea(request.transform.crop, rotated.width, rotated.height);
      workingImage = cropRgbaImageData(rotated, crop);
    }

    const target = resolveImageResizeTarget(
      workingImage.width,
      workingImage.height,
      resolvedProfile,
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
    if (!hasTransform && !target.resized && webpBytes.byteLength >= request.bytes.byteLength) {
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

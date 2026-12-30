/**
 * Worker 内纯 CPU RGBA 像素几何变换与分段降采样模块（无 DOM Canvas 依赖）。
 * 服务于超长条漫（> 16,383px）按条带缩放切片，以及浏览器快路径不可用时的旋转裁切。
 */

import type { PixelCropArea, RightAngleRotation } from '../../core/image-compression.ts';

const RGBA_CHANNELS = 4;
const HORIZONTAL_BAND_MAX_SRC_ROWS = 128;

/** 返回与视图长度精确一致的独立 ArrayBuffer，避免子切片偏移干扰 WASM/Blob 读取。 */
export const toExactArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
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

/** 兼容浏览器与无全局 ImageData 构造器的 Node 测试环境构造 ImageData 对象。 */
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

/** 计算 90° 整数倍旋转后的画布宽高（90°/270° 交换宽高）。 */
export const resolveRotatedDimensions = (
  width: number,
  height: number,
  rotation: RightAngleRotation,
): { width: number; height: number } =>
  rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };

/**
 * 按 90° 旋转逆映射直接提取目标裁剪子区域，避免先旋转整帧分配全分辨率中间缓冲。
 * 当旋转为 0° 且覆盖整图时零拷贝直接返回原 ImageData。
 */
export const extractRotatedCropRgba = (
  source: ImageData,
  crop: PixelCropArea,
  rotation: RightAngleRotation,
): ImageData => {
  const srcW = source.width;
  const srcH = source.height;
  if (
    rotation === 0 &&
    crop.x === 0 &&
    crop.y === 0 &&
    crop.width === srcW &&
    crop.height === srcH
  ) {
    return source;
  }

  const out = new Uint8ClampedArray(crop.width * crop.height * RGBA_CHANNELS);
  const src = source.data;

  if (rotation === 0) {
    const srcStride = srcW * RGBA_CHANNELS;
    const dstStride = crop.width * RGBA_CHANNELS;
    const srcXBytes = crop.x * RGBA_CHANNELS;
    for (let row = 0; row < crop.height; row += 1) {
      const srcOffset = (crop.y + row) * srcStride + srcXBytes;
      out.set(src.subarray(srcOffset, srcOffset + dstStride), row * dstStride);
    }
    return createImageDataSafe(out, crop.width, crop.height);
  }

  for (let dstY = 0; dstY < crop.height; dstY += 1) {
    const ry = crop.y + dstY;
    for (let dstX = 0; dstX < crop.width; dstX += 1) {
      const rx = crop.x + dstX;
      let sx = 0;
      let sy = 0;
      if (rotation === 90) {
        sx = ry;
        sy = srcH - 1 - rx;
      } else if (rotation === 180) {
        sx = srcW - 1 - rx;
        sy = srcH - 1 - ry;
      } else {
        sx = srcW - 1 - ry;
        sy = rx;
      }
      const srcPx = (sy * srcW + sx) * RGBA_CHANNELS;
      const dstPx = (dstY * crop.width + dstX) * RGBA_CHANNELS;
      out[dstPx] = src[srcPx] ?? 0;
      out[dstPx + 1] = src[srcPx + 1] ?? 0;
      out[dstPx + 2] = src[srcPx + 2] ?? 0;
      out[dstPx + 3] = src[srcPx + 3] ?? 0;
    }
  }

  return createImageDataSafe(out, crop.width, crop.height);
};

/**
 * 使用预乘 Alpha 分数覆盖区域平均算法按条带降采样输出切片，限制超长条漫峰值内存。
 * 当目标尺寸与源图一致时直接按行切片拷贝，不触发重采样计算。
 */
export const resizeRgbaSlice = (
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

/** 对整幅 ImageData 执行高质量降采样，内部复用 resizeRgbaSlice 单切片路径。 */
export const resizeRgbaImageData = (
  source: ImageData,
  targetWidth: number,
  targetHeight: number,
): ImageData => resizeRgbaSlice(source, targetWidth, targetHeight, 0, targetHeight);

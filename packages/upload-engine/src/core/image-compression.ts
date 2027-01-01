import { IMAGE_COMPRESSION_PROFILES, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { UploadEngineCompressionProfileKey } from '@moelian/contracts/common';

import { isAnimatedWebp, probeImageDimensions } from './image-dimensions.ts';
import type { ImageDimensions } from './image-dimensions.ts';

export interface ImageResizeTarget {
  width: number;
  height: number;
  resized: boolean;
}

/** 旋转后源图像素坐标系下的矩形裁剪区域（单位：px）。 */
export interface PixelCropArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 支持的顺时针直角旋转角度（单位：度）。 */
export type RightAngleRotation = 0 | 90 | 180 | 270;

export interface WebpPassThroughOptions {
  profile: UploadEngineCompressionProfileKey;
  allowAnimatedPassThrough: boolean;
  allowSlicing: boolean;
}

export interface WebpPassThroughCheck {
  passThrough: boolean;
  animated: boolean;
  probed: ImageDimensions | null;
}

const clampScaledDimension = (value: number, limit: number): number =>
  Math.min(limit, Math.max(1, Math.round(value)));

const fitWithinBox = (
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): ImageResizeTarget => {
  if (width <= maxWidth && height <= maxHeight) {
    return { width, height, resized: false };
  }
  const scale = Math.min(maxWidth / width, maxHeight / height);
  return {
    width: clampScaledDimension(width * scale, maxWidth),
    height: clampScaledDimension(height * scale, maxHeight),
    resized: true,
  };
};

// 漫画策略对竖图/条漫只约束宽度以保留纵向阅读比例，跨页横图按双页包络框缩放。
export const resolveImageResizeTarget = (
  width: number,
  height: number,
  profile: UploadEngineCompressionProfileKey,
): ImageResizeTarget => {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width, height, resized: false };
  }

  const spec = IMAGE_COMPRESSION_PROFILES[profile];
  switch (spec.mode) {
    case 'contain':
      return fitWithinBox(width, height, spec.maxWidth, spec.maxHeight);
    case 'manga': {
      if (height >= width) {
        if (width <= spec.portraitMaxWidth) {
          return { width, height, resized: false };
        }
        const scale = spec.portraitMaxWidth / width;
        return {
          width: clampScaledDimension(width * scale, spec.portraitMaxWidth),
          height: Math.max(1, Math.round(height * scale)),
          resized: true,
        };
      }
      return fitWithinBox(width, height, spec.landscapeMaxWidth, spec.landscapeMaxHeight);
    }
    case 'long-edge':
      return fitWithinBox(width, height, spec.maxLongEdge, spec.maxLongEdge);
    default: {
      const exhaustive: never = spec;
      throw new RangeError(`不支持的压缩策略模式: ${String(exhaustive)}`);
    }
  }
};

export const inspectWebpPassThrough = (
  bytes: Uint8Array,
  options: WebpPassThroughOptions,
): WebpPassThroughCheck => {
  const animated = isAnimatedWebp(bytes);
  const probed = probeImageDimensions(bytes);
  if (animated) {
    return {
      passThrough: options.allowAnimatedPassThrough,
      animated: true,
      probed,
    };
  }
  if (probed === null) {
    return { passThrough: false, animated: false, probed: null };
  }
  const target = resolveImageResizeTarget(probed.width, probed.height, options.profile);
  const needsSlicing = options.allowSlicing && target.height > UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE;
  return {
    passThrough: !target.resized && !needsSlicing,
    animated: false,
    probed,
  };
};

export const normalizeRightAngleRotation = (rotation = 0): RightAngleRotation => {
  if (!Number.isFinite(rotation)) {
    throw new RangeError('旋转角度必须为有限数值');
  }
  const normalized = ((rotation % 360) + 360) % 360;
  if (normalized === 0 || normalized === 360) {
    return 0;
  }
  if (normalized === 90 || normalized === 180 || normalized === 270) {
    return normalized;
  }
  throw new RangeError(`旋转角度仅支持 90° 整数倍，收到 ${rotation}°`);
};

const clampCropAxis = (
  offset: number,
  span: number,
  sourceSize: number,
): { start: number; size: number } => {
  const safeOffset = Number.isFinite(offset) ? offset : 0;
  const safeSpan = Number.isFinite(span) ? span : 0;
  const start = Math.min(Math.max(0, Math.round(safeOffset)), sourceSize - 1);
  const rawEnd = Math.round(safeOffset + Math.max(0, safeSpan));
  const end = Math.min(sourceSize, Math.max(start + 1, rawEnd));
  return { start, size: end - start };
};

export const normalizePixelCropArea = (
  crop: PixelCropArea,
  sourceWidth: number,
  sourceHeight: number,
): PixelCropArea => {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth < 1 ||
    sourceHeight < 1
  ) {
    throw new RangeError('源图尺寸必须为正数');
  }
  const srcWidth = Math.floor(sourceWidth);
  const srcHeight = Math.floor(sourceHeight);
  const horizontal = clampCropAxis(crop.x, crop.width, srcWidth);
  const vertical = clampCropAxis(crop.y, crop.height, srcHeight);
  return {
    x: horizontal.start,
    y: vertical.start,
    width: horizontal.size,
    height: vertical.size,
  };
};

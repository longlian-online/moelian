import { IMAGE_COMPRESSION_PROFILES } from '@moelian/contracts/common';
import type {
  ImageCompressionProfile,
  ImageCompressionProfileKey,
} from '@moelian/contracts/common';

export interface ImageResizeTarget {
  width: number;
  height: number;
  resized: boolean;
}

export interface PixelCropArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

const resolveProfileSpec = (
  profile: ImageCompressionProfileKey | ImageCompressionProfile,
): ImageCompressionProfile =>
  typeof profile === 'string' ? IMAGE_COMPRESSION_PROFILES[profile] : profile;

const clampScaledDimension = (value: number, limit: number): number =>
  Math.min(limit, Math.max(1, Math.round(value)));

export const resolveProfileWebpQuality = (
  profile: ImageCompressionProfileKey | ImageCompressionProfile,
): number => resolveProfileSpec(profile).webpQuality;

export const resolveImageResizeTarget = (
  width: number,
  height: number,
  profile: ImageCompressionProfileKey | ImageCompressionProfile,
): ImageResizeTarget => {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width, height, resized: false };
  }

  const spec = resolveProfileSpec(profile);
  switch (spec.mode) {
    case 'contain': {
      if (width <= spec.maxWidth && height <= spec.maxHeight) {
        return { width, height, resized: false };
      }
      const scale = Math.min(spec.maxWidth / width, spec.maxHeight / height);
      return {
        width: clampScaledDimension(width * scale, spec.maxWidth),
        height: clampScaledDimension(height * scale, spec.maxHeight),
        resized: true,
      };
    }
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
      if (width <= spec.landscapeMaxWidth && height <= spec.landscapeMaxHeight) {
        return { width, height, resized: false };
      }
      const scale = Math.min(spec.landscapeMaxWidth / width, spec.landscapeMaxHeight / height);
      return {
        width: clampScaledDimension(width * scale, spec.landscapeMaxWidth),
        height: clampScaledDimension(height * scale, spec.landscapeMaxHeight),
        resized: true,
      };
    }
    case 'long-edge': {
      const longEdge = Math.max(width, height);
      if (longEdge <= spec.maxLongEdge) {
        return { width, height, resized: false };
      }
      const scale = spec.maxLongEdge / longEdge;
      return {
        width: clampScaledDimension(width * scale, spec.maxLongEdge),
        height: clampScaledDimension(height * scale, spec.maxLongEdge),
        resized: true,
      };
    }
  }
  const exhaustive: never = spec;
  throw new RangeError(`不支持的压缩策略模式: ${String(exhaustive)}`);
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

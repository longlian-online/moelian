import { z } from 'zod';

import { MAX_IMAGE_CANVAS_EDGE } from './upload-constants.ts';

export { MAX_IMAGE_CANVAS_EDGE } from './upload-constants.ts';

export const ImageDimensionValueSchema = z
  .number()
  .int()
  .positive('图片尺寸必须为正整数')
  .max(MAX_IMAGE_CANVAS_EDGE, `图片单边尺寸不能超过 ${MAX_IMAGE_CANVAS_EDGE}px`);

export const ImageDimensionsSchema = z.object({
  width: ImageDimensionValueSchema,
  height: ImageDimensionValueSchema,
});
export type ImageDimensions = z.infer<typeof ImageDimensionsSchema>;

export const INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE = '图片宽高必须成对提供' as const;

export const hasIncompleteImageDimensions = (dimensions: {
  width?: number;
  height?: number;
}): boolean => (dimensions.width === undefined) !== (dimensions.height === undefined);

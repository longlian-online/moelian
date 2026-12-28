import { z } from 'zod';

import {
  hasIncompleteImageDimensions,
  ImageDimensionValueSchema,
  INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE,
} from './image-dimensions.ts';

export const NOVEL_INDEX_FILENAME = 'index.json';
export const NOVEL_INDEX_MAX_BYTES = 10 * 1024 * 1024;
export const NOVEL_IMAGE_NAME_PATTERN = /^[\w-]+$/;
export const NOVEL_LEGACY_IMAGE_URL_PATTERN = /^https?:\/\//i;

export const ResolvedNovelBlockSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    content: z.string(),
  }),
  z.object({
    type: z.literal('img'),
    url: z.string(),
    width: ImageDimensionValueSchema.optional(),
    height: ImageDimensionValueSchema.optional(),
  }),
]);

export const NovelIndexBlockSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    content: z.string().max(2_000_000),
  }),
  z.object({
    type: z.literal('img'),
    url: z.string().regex(NOVEL_IMAGE_NAME_PATTERN),
    width: ImageDimensionValueSchema.optional(),
    height: ImageDimensionValueSchema.optional(),
  }),
]);
export type NovelIndexBlock = z.infer<typeof NovelIndexBlockSchema>;

export const NovelIndexSchema = z
  .array(NovelIndexBlockSchema)
  .min(1)
  .max(100_000)
  .superRefine((blocks, ctx) => {
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index];
      if (block?.type !== 'img') continue;
      if (hasIncompleteImageDimensions(block)) {
        ctx.addIssue({
          code: 'custom',
          path: [index],
          message: INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE,
        });
      }
    }
  });

// 读侧兼容历史 index.json 中 img.url 为完整 http(s):// 地址，写侧仍以 NovelIndexSchema 强制短名。
export const ReadableNovelIndexBlockSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    content: z.string().max(2_000_000),
  }),
  z.object({
    type: z.literal('img'),
    url: z
      .string()
      .refine(
        (value) =>
          NOVEL_IMAGE_NAME_PATTERN.test(value) || NOVEL_LEGACY_IMAGE_URL_PATTERN.test(value),
      ),
    width: ImageDimensionValueSchema.optional(),
    height: ImageDimensionValueSchema.optional(),
  }),
]);
export type ReadableNovelIndexBlock = z.infer<typeof ReadableNovelIndexBlockSchema>;

export const ReadableNovelIndexSchema = z.array(ReadableNovelIndexBlockSchema).min(1).max(100_000);

export const countNovelWords = (blocks: ReadonlyArray<NovelIndexBlock>): number => {
  let total = 0;
  for (const block of blocks) {
    if (block.type !== 'text') continue;
    const stripped = block.content.replace(/\s+/g, '');
    for (const _ch of stripped) {
      total += 1;
    }
  }
  return total;
};

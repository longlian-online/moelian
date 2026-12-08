import { z } from 'zod';

export const NOVEL_INDEX_FILENAME = 'index.json';
export const NOVEL_INDEX_MAX_BYTES = 10 * 1024 * 1024;
export const NOVEL_IMAGE_NAME_PATTERN = /^[\w-]+$/;

export const NovelIndexBlockSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    content: z.string().max(2_000_000),
  }),
  z.object({
    type: z.literal('img'),
    url: z.string().regex(NOVEL_IMAGE_NAME_PATTERN),
  }),
]);
export type NovelIndexBlock = z.infer<typeof NovelIndexBlockSchema>;

export const NovelIndexSchema = z.array(NovelIndexBlockSchema).min(1).max(100_000);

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

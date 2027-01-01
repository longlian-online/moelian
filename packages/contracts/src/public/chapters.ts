import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import {
  ContentTypeSchema,
  ImageDimensionValueSchema,
  MangaPageDimensionValueSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  SerialStatusSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import { rateLimit } from '../rate-limit-meta.ts';
import { PublicWorkChapterItemSchema } from './works.ts';

export const PublicChapterIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type PublicChapterIdParams = z.infer<typeof PublicChapterIdParamsSchema>;

export const PublicChapterNovelBlockSchema = z.discriminatedUnion('type', [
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
export type PublicChapterNovelBlock = z.infer<typeof PublicChapterNovelBlockSchema>;

export const PublicChapterMangaPageSchema = z.object({
  url: z.string(),
  width: MangaPageDimensionValueSchema.optional(),
  height: MangaPageDimensionValueSchema.optional(),
});
export type PublicChapterMangaPage = z.infer<typeof PublicChapterMangaPageSchema>;

export const PublicChapterContentSchema = z.object({
  chapterId: PositiveIntIdSchema,
  contentType: ContentTypeSchema,
  pageCount: z.number().int().nonnegative().nullable(),
  wordCount: z.number().int().nonnegative().nullable(),
  work: z.object({
    id: PositiveIntIdSchema,
    title: z.string(),
    author: z.string(),
    serialStatus: SerialStatusSchema,
  }),
  manga: z
    .object({
      urls: z.array(z.string()),
      pages: z.array(PublicChapterMangaPageSchema).optional(),
    })
    .optional(),
  novel: z
    .object({
      blocks: z.array(PublicChapterNovelBlockSchema),
    })
    .optional(),
  chapters: z.array(PublicWorkChapterItemSchema),
});
export type PublicChapterContent = z.infer<typeof PublicChapterContentSchema>;

const getContent = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/chapters/{id}/content',
      inputStructure: 'detailed',
      summary: '获取公开章节阅读内容',
      tags: ['Public / Chapters'],
    }),
    rateLimit({
      label: '章节阅读内容',
      unit: '话',
      featured: true,
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 60, maxRequests: 10, blockSeconds: 60 },
        globalHourlyBudget: {
          enabled: true,
          softLimit: 3000,
          degradedPerIpLimit: 4,
          hardLimit: 5000,
        },
        message: '翻阅太快啦，休息一下再继续阅读吧',
      },
    }),
  )
  .errors({
    RESOURCE_NOT_READY: DOMAIN_ERRORS.RESOURCE_NOT_READY,
  })
  .input(
    z.object({
      params: PublicChapterIdParamsSchema,
    }),
  )
  .output(PublicChapterContentSchema);

export const publicChaptersContract = {
  getContent,
};

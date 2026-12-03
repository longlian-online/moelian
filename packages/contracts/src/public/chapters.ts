import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import {
  ContentTypeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  SerialStatusSchema,
} from '../common/index.ts';
import { PublicWorkChapterItemSchema } from './works.ts';

export const PublicChapterIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type PublicChapterIdParams = z.infer<typeof PublicChapterIdParamsSchema>;

export const PublicChapterContentSchema = z.object({
  chapterId: PositiveIntIdSchema,
  contentType: ContentTypeSchema,
  work: z.object({
    id: PositiveIntIdSchema,
    title: z.string(),
    author: z.string(),
    serialStatus: SerialStatusSchema,
  }),
  manga: z
    .object({
      urls: z.array(z.string()),
    })
    .optional(),
  novel: z
    .object({
      url: z.string().optional(),
      urlMap: z.record(z.string(), z.string()).optional(),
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
      summary: '获取公开章节阅读内容（兼容漫画与小说新旧双存储格式）',
      tags: ['Public / Chapters'],
    }),
  )
  .input(
    z.object({
      params: PublicChapterIdParamsSchema,
    }),
  )
  .output(PublicChapterContentSchema);

export const publicChaptersContract = {
  getContent,
};

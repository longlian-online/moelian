import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import {
  ContentTypeSchema,
  createPaginatedSchema,
  createPaginationQuerySchema,
  createPositiveIntParamSchema,
  IsoDateTimeSchema,
  LengthTypeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  PublicWorkSortSchema,
  QueryStringArraySchema,
  SerialStatusSchema,
  TagMatchModeSchema,
  WorkTagBadgeSchema,
} from '../common/index.ts';

export const PublicWorkIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type PublicWorkIdParams = z.infer<typeof PublicWorkIdParamsSchema>;

export const PublicWorkListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 24,
  maxLimit: 100,
}).extend({
  contentType: ContentTypeSchema,
  key: z.string().trim().max(100).optional(),
  tags: QueryStringArraySchema.optional(),
  tagMatchMode: TagMatchModeSchema.optional(),
  sortType: PublicWorkSortSchema.default('UPDATE'),
});
export type PublicWorkListQuery = z.infer<typeof PublicWorkListQuerySchema>;

export const PublicWorkRecommendQuerySchema = z.object({
  limit: createPositiveIntParamSchema(20).default(4),
});
export type PublicWorkRecommendQuery = z.infer<typeof PublicWorkRecommendQuerySchema>;

export const PublicWorkSummarySchema = z.object({
  id: PositiveIntIdSchema,
  title: z.string(),
  coverUrl: z.string().nullable(),
  author: z.string(),
  group: z.string().nullable(),
  contentType: ContentTypeSchema,
  lengthType: LengthTypeSchema,
  serialStatus: SerialStatusSchema,
  description: z.string(),
  tags: z.array(WorkTagBadgeSchema),
  lastChapterSortOrder: z.number().int().positive().nullable(),
  lastChapterPublishedAt: IsoDateTimeSchema.nullable(),
});
export type PublicWorkSummary = z.infer<typeof PublicWorkSummarySchema>;

export const PublicWorkChapterItemSchema = z.object({
  id: PositiveIntIdSchema,
  title: z.string(),
  sortOrder: z.number().int().positive(),
  pageCount: z.number().int().nonnegative().nullable(),
  wordCount: z.number().int().nonnegative().nullable(),
});
export type PublicWorkChapterItem = z.infer<typeof PublicWorkChapterItemSchema>;

export const PublicWorkDetailSchema = PublicWorkSummarySchema.extend({
  lastChapterTitle: z.string().nullable(),
  chapters: z.array(PublicWorkChapterItemSchema),
});
export type PublicWorkDetail = z.infer<typeof PublicWorkDetailSchema>;

export const PublicWorkListOutputSchema = createPaginatedSchema(PublicWorkSummarySchema);
export type PublicWorkListOutput = z.infer<typeof PublicWorkListOutputSchema>;

const list = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/works',
      inputStructure: 'detailed',
      summary: '分页查询公开作品列表',
      tags: ['Public / Works'],
    }),
  )
  .input(
    z.object({
      query: PublicWorkListQuerySchema,
    }),
  )
  .output(PublicWorkListOutputSchema);

const get = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/works/{id}',
      inputStructure: 'detailed',
      summary: '获取公开作品详情',
      tags: ['Public / Works'],
    }),
  )
  .input(
    z.object({
      params: PublicWorkIdParamsSchema,
    }),
  )
  .output(PublicWorkDetailSchema);

const recommend = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/works/{id}/recommendations',
      inputStructure: 'detailed',
      summary: '获取相关作品推荐',
      tags: ['Public / Works'],
    }),
  )
  .input(
    z.object({
      params: PublicWorkIdParamsSchema,
      query: PublicWorkRecommendQuerySchema,
    }),
  )
  .output(PublicWorkListOutputSchema);

export const publicWorksContract = {
  list,
  get,
  recommend,
};

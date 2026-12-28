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
  contentType: ContentTypeSchema.optional(),
  key: z.string().trim().max(100).optional(),
  tags: QueryStringArraySchema.optional(),
  tagMatchMode: TagMatchModeSchema.optional(),
  sortType: PublicWorkSortSchema.default('UPDATE'),
  collection: z.enum(['works', 'submissions']).optional(),
});
export type PublicWorkListQuery = z.infer<typeof PublicWorkListQuerySchema>;

export const PublicWorkPopularQuerySchema = z.object({
  contentType: ContentTypeSchema.optional(),
  excludeId: PositiveIntIdParamSchema.optional(),
  limit: createPositiveIntParamSchema(20).default(4),
});
export type PublicWorkPopularQuery = z.infer<typeof PublicWorkPopularQuerySchema>;

export const PublicWorkSuggestQuerySchema = z.object({
  key: z.string().trim().min(1).max(100),
});
export type PublicWorkSuggestQuery = z.infer<typeof PublicWorkSuggestQuerySchema>;

export const PublicWorkSuggestionSchema = z.object({
  id: PositiveIntIdSchema,
  title: z.string(),
  author: z.string(),
  group: z.string().nullable(),
  coverUrl: z.string().nullable(),
  contentType: ContentTypeSchema,
});
export type PublicWorkSuggestion = z.infer<typeof PublicWorkSuggestionSchema>;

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
  publishedChapterCount: z.number().int().nonnegative(),
  lastChapterSortOrder: z.number().int().positive().nullable(),
  lastChapterPublishedAt: IsoDateTimeSchema.nullable(),
  // 可选以兼容滚动发布或 API 回退到旧版本期间的响应契约。
  publishedAt: IsoDateTimeSchema.nullable().optional(),
  updatedAt: IsoDateTimeSchema.optional(),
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
  // 可选以兼容滚动发布或 API 回退到旧版本期间的响应契约。
  shareCoverUrl: z.string().nullable().optional(),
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

const popular = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/works/popular',
      inputStructure: 'detailed',
      summary: '获取近 24 小时热门作品列表',
      tags: ['Public / Works'],
    }),
  )
  .input(
    z.object({
      query: PublicWorkPopularQuerySchema,
    }),
  )
  .output(z.array(PublicWorkSummarySchema));

const suggest = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/works/suggest',
      inputStructure: 'detailed',
      summary: '获取作品关键词搜索联想',
      tags: ['Public / Works'],
    }),
  )
  .input(
    z.object({
      query: PublicWorkSuggestQuerySchema,
    }),
  )
  .output(z.array(PublicWorkSuggestionSchema));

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

export const publicWorksContract = {
  list,
  popular,
  suggest,
  get,
};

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
  QueryPositiveIntArraySchema,
  QueryStringArraySchema,
  SerialStatusSchema,
  SiteDateSchema,
  TagMatchModeSchema,
  WORK_RANKING_PERIODS,
  WorkRankingPeriodSchema,
  WorkTagBadgeSchema,
} from '../common/index.ts';
import type { WorkRankingPeriod } from '../common/index.ts';
import { rateLimit } from '../rate-limit-meta.ts';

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

export const PublicWorkRandomQuerySchema = z.object({
  contentType: ContentTypeSchema.optional(),
  excludeWorkIds: QueryPositiveIntArraySchema.pipe(z.array(PositiveIntIdSchema).max(50))
    .describe('临时排除的作品 ID 列表（最多 50 个），防止连续抽取重复')
    .optional(),
});
export type PublicWorkRandomQuery = z.infer<typeof PublicWorkRandomQuerySchema>;

export const PublicWorkTimelineQuerySchema = z.object({
  days: createPositiveIntParamSchema(14).default(7),
  contentType: ContentTypeSchema.optional(),
});
export type PublicWorkTimelineQuery = z.infer<typeof PublicWorkTimelineQuerySchema>;

export const PUBLIC_WORK_RANKING_PERIODS = WORK_RANKING_PERIODS;
export const PublicWorkRankingPeriodSchema = WorkRankingPeriodSchema;
export type PublicWorkRankingPeriod = WorkRankingPeriod;

export const PublicWorkRankingQuerySchema = z.object({
  period: PublicWorkRankingPeriodSchema.default('day'),
  contentType: ContentTypeSchema.optional(),
  limit: createPositiveIntParamSchema(50).default(9),
});
export type PublicWorkRankingQuery = z.infer<typeof PublicWorkRankingQuerySchema>;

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

export const PublicWorkRandomOutputSchema = z.object({
  work: PublicWorkSummarySchema,
  firstChapterId: PositiveIntIdSchema.nullable(),
});
export type PublicWorkRandomOutput = z.infer<typeof PublicWorkRandomOutputSchema>;

export const PublicWorkTimelineItemSchema = z.object({
  work: PublicWorkSummarySchema,
  latestChapterId: PositiveIntIdSchema,
  latestChapterTitle: z.string(),
  latestChapterSortOrder: z.number().int().positive(),
  updatedAt: IsoDateTimeSchema,
});
export type PublicWorkTimelineItem = z.infer<typeof PublicWorkTimelineItemSchema>;

export const PublicWorkTimelineDaySchema = z.object({
  date: SiteDateSchema,
  count: z.number().int().nonnegative(),
  items: z.array(PublicWorkTimelineItemSchema),
});
export type PublicWorkTimelineDay = z.infer<typeof PublicWorkTimelineDaySchema>;

export const PublicWorkTimelineOutputSchema = z.object({
  days: z.array(PublicWorkTimelineDaySchema),
});
export type PublicWorkTimelineOutput = z.infer<typeof PublicWorkTimelineOutputSchema>;

export const PublicWorkRankingItemSchema = z.object({
  rank: PositiveIntIdSchema,
  heatScore: z.number().int().nonnegative(),
  work: PublicWorkSummarySchema,
});
export type PublicWorkRankingItem = z.infer<typeof PublicWorkRankingItemSchema>;

export const PublicWorkRankingOutputSchema = z.object({
  period: PublicWorkRankingPeriodSchema,
  updatedAt: IsoDateTimeSchema,
  items: z.array(PublicWorkRankingItemSchema),
});
export type PublicWorkRankingOutput = z.infer<typeof PublicWorkRankingOutputSchema>;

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

const random = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/works/random',
      inputStructure: 'detailed',
      summary: '随机抽取 1 部已上架公开作品',
      tags: ['Public / Works'],
    }),
  )
  .input(
    z.object({
      query: PublicWorkRandomQuerySchema,
    }),
  )
  .output(PublicWorkRandomOutputSchema);

const timeline = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/works/timeline',
      inputStructure: 'detailed',
      summary: '获取近 N 日按站点自然日分组的作品更新时间线',
      tags: ['Public / Works'],
    }),
  )
  .input(
    z.object({
      query: PublicWorkTimelineQuerySchema,
    }),
  )
  .output(PublicWorkTimelineOutputSchema);

const rankings = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/works/rankings',
      inputStructure: 'detailed',
      summary: '获取按昨日/近 7 日/近 30 日聚合的作品热度排行榜',
      tags: ['Public / Works'],
    }),
  )
  .input(
    z.object({
      query: PublicWorkRankingQuerySchema,
    }),
  )
  .output(PublicWorkRankingOutputSchema);

const get = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/works/{id}',
      inputStructure: 'detailed',
      summary: '获取公开作品详情',
      tags: ['Public / Works'],
    }),
    rateLimit({
      label: '作品详情页',
      unit: '次',
      featured: true,
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 60, maxRequests: 60, blockSeconds: 0 },
        globalHourlyBudget: null,
        message: '访问过于频繁，请稍后再试',
      },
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
  random,
  timeline,
  rankings,
  get,
};

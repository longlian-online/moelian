import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  ContentTypeSchema,
  createPaginatedSchema,
  createPositiveIntParamSchema,
  DAY_MS,
  IsoDateTimeSchema,
  LengthTypeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  SiteDateSchema,
  siteDayStart,
  SortOrderSchema,
  WorkRankingPeriodSchema,
} from '../common/index.ts';

const BaseDateRangeSchema = z.object({
  start: SiteDateSchema,
  end: SiteDateSchema,
});

const BaseAnalyticsFilterSchema = BaseDateRangeSchema.extend({
  contentType: ContentTypeSchema.optional(),
  lengthType: LengthTypeSchema.optional(),
});

const applyDateRangeCheck = <T extends z.ZodType<{ start: string; end: string }>>(schema: T) =>
  schema
    .refine((value) => value.start <= value.end, '开始日期不能晚于结束日期')
    .refine(
      (value) =>
        siteDayStart(value.end).getTime() - siteDayStart(value.start).getTime() < 366 * DAY_MS,
      '最多查询 366 天',
    );

export const AnalyticsWorkSortKeySchema = z.enum([
  'title',
  'contentType',
  'detailViews',
  'chapterViews',
  'completionRate',
  'shareClicks',
  'quoteClicks',
]);
export type AnalyticsWorkSortKey = z.infer<typeof AnalyticsWorkSortKeySchema>;

export const AnalyticsChapterSortKeySchema = z.enum([
  'sortOrder',
  'title',
  'chapterViews',
  'completions',
  'completionRate',
  'quoteClicks',
]);
export type AnalyticsChapterSortKey = z.infer<typeof AnalyticsChapterSortKeySchema>;

const paginationShape = {
  page: PositiveIntIdParamSchema.optional(),
  limit: createPositiveIntParamSchema(50).optional(),
  order: SortOrderSchema.optional(),
};

export const AdminAnalyticsDateRangeQuerySchema = applyDateRangeCheck(BaseDateRangeSchema);
export type AdminAnalyticsDateRangeQuery = z.infer<typeof AdminAnalyticsDateRangeQuerySchema>;

export const AdminAnalyticsOverviewQuerySchema = applyDateRangeCheck(BaseAnalyticsFilterSchema);
export type AdminAnalyticsOverviewQuery = z.infer<typeof AdminAnalyticsOverviewQuerySchema>;

export const AdminAnalyticsWorksQuerySchema = applyDateRangeCheck(
  BaseAnalyticsFilterSchema.extend({
    ...paginationShape,
    sort: AnalyticsWorkSortKeySchema.optional(),
  }),
);
export type AdminAnalyticsWorksQuery = z.infer<typeof AdminAnalyticsWorksQuerySchema>;

export const AdminAnalyticsChaptersQuerySchema = applyDateRangeCheck(
  BaseDateRangeSchema.extend({
    ...paginationShape,
    sort: AnalyticsChapterSortKeySchema.optional(),
  }),
);
export type AdminAnalyticsChaptersQuery = z.infer<typeof AdminAnalyticsChaptersQuerySchema>;

export const AdminAnalyticsRankingsQuerySchema = z.object({
  period: WorkRankingPeriodSchema.default('day'),
  contentType: ContentTypeSchema.optional(),
  limit: createPositiveIntParamSchema(50).default(20),
});
export type AdminAnalyticsRankingsQuery = z.infer<typeof AdminAnalyticsRankingsQuerySchema>;

export const AdminAnalyticsWorkIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type AdminAnalyticsWorkIdParams = z.infer<typeof AdminAnalyticsWorkIdParamsSchema>;

export const AnalyticsMetricsSchema = z.object({
  detailViews: z.number().nonnegative(),
  chapterViews: z.number().nonnegative(),
  completions: z.number().nonnegative(),
  attempts: z.number().nonnegative(),
  completedAttempts: z.number().nonnegative(),
  completionRate: z.number().min(0).max(1).nullable(),
  shareClicks: z.number().nonnegative(),
  quoteClicks: z.number().nonnegative(),
});
export type AnalyticsMetrics = z.infer<typeof AnalyticsMetricsSchema>;

export const AnalyticsWorkDaySchema = AnalyticsMetricsSchema.extend({
  date: SiteDateSchema,
});
export type AnalyticsWorkDay = z.infer<typeof AnalyticsWorkDaySchema>;

export const AnalyticsHotKeywordSchema = z.object({
  keyword: z.string(),
  count: z.number().int().nonnegative(),
});
export type AnalyticsHotKeyword = z.infer<typeof AnalyticsHotKeywordSchema>;

export const AnalyticsOverviewOutputSchema = z.object({
  overview: AnalyticsMetricsSchema,
  trend: z.array(AnalyticsWorkDaySchema),
  hotKeywords: z.array(AnalyticsHotKeywordSchema),
  classificationCount: z.number().int().nonnegative(),
});
export type AnalyticsOverviewOutput = z.infer<typeof AnalyticsOverviewOutputSchema>;

export const AnalyticsPulseOutputSchema = z.object({
  readyDraftChapterCount: z.number().int().nonnegative(),
  worksWithReadyDraftCount: z.number().int().nonnegative(),
});
export type AnalyticsPulseOutput = z.infer<typeof AnalyticsPulseOutputSchema>;

export const AnalyticsWorkSummarySchema = AnalyticsMetricsSchema.extend({
  id: PositiveIntIdSchema,
  title: z.string(),
  contentType: ContentTypeSchema,
  lengthType: LengthTypeSchema,
});
export type AnalyticsWorkSummary = z.infer<typeof AnalyticsWorkSummarySchema>;

export const AnalyticsWorkRankItemSchema = AnalyticsWorkSummarySchema.extend({
  coverUrl: z.string().nullable(),
});
export type AnalyticsWorkRankItem = z.infer<typeof AnalyticsWorkRankItemSchema>;

export const AnalyticsWorksOutputSchema = createPaginatedSchema(AnalyticsWorkRankItemSchema);
export type AnalyticsWorksOutput = z.infer<typeof AnalyticsWorksOutputSchema>;

export const AnalyticsWorkDetailOutputSchema = z.object({
  work: AnalyticsWorkSummarySchema,
  trend: z.array(AnalyticsWorkDaySchema),
});
export type AnalyticsWorkDetailOutput = z.infer<typeof AnalyticsWorkDetailOutputSchema>;

export const AnalyticsChapterRankItemSchema = AnalyticsMetricsSchema.extend({
  id: PositiveIntIdSchema,
  title: z.string(),
  sortOrder: z.number().int().positive(),
});
export type AnalyticsChapterRankItem = z.infer<typeof AnalyticsChapterRankItemSchema>;

export const AnalyticsWorkChaptersOutputSchema = createPaginatedSchema(
  AnalyticsChapterRankItemSchema,
);
export type AnalyticsWorkChaptersOutput = z.infer<typeof AnalyticsWorkChaptersOutputSchema>;

export const AnalyticsHotRankingWorkSchema = z.object({
  id: PositiveIntIdSchema,
  title: z.string(),
  contentType: ContentTypeSchema,
  lengthType: LengthTypeSchema,
  coverUrl: z.string().nullable(),
});
export type AnalyticsHotRankingWork = z.infer<typeof AnalyticsHotRankingWorkSchema>;

export const AnalyticsHotRankingItemSchema = z.object({
  rank: PositiveIntIdSchema,
  heatScore: z.number().int().nonnegative(),
  work: AnalyticsHotRankingWorkSchema,
});
export type AnalyticsHotRankingItem = z.infer<typeof AnalyticsHotRankingItemSchema>;

export const AnalyticsHotRankingsOutputSchema = z.object({
  period: WorkRankingPeriodSchema,
  updatedAt: IsoDateTimeSchema,
  fallbackToAllTime: z.boolean(),
  items: z.array(AnalyticsHotRankingItemSchema),
});
export type AnalyticsHotRankingsOutput = z.infer<typeof AnalyticsHotRankingsOutputSchema>;

const overview = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/analytics/overview',
      inputStructure: 'detailed',
      summary: '查询全站阅读数据总览、按日趋势与热搜词',
      tags: ['Admin / Analytics'],
    }),
  )
  .input(
    z.object({
      query: AdminAnalyticsOverviewQuerySchema,
    }),
  )
  .output(AnalyticsOverviewOutputSchema);

const pulse = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/analytics/pulse',
      inputStructure: 'detailed',
      summary: '查询实时待发布章节与待处理作品计数',
      tags: ['Admin / Analytics'],
    }),
  )
  .output(AnalyticsPulseOutputSchema);

const works = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/analytics/works',
      inputStructure: 'detailed',
      summary: '分页查询作品阅读数据排行',
      tags: ['Admin / Analytics'],
    }),
  )
  .input(
    z.object({
      query: AdminAnalyticsWorksQuerySchema,
    }),
  )
  .output(AnalyticsWorksOutputSchema);

const workDetail = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/analytics/works/{id}',
      inputStructure: 'detailed',
      summary: '查询单作品阅读数据摘要与按日趋势',
      tags: ['Admin / Analytics'],
    }),
  )
  .input(
    z.object({
      params: AdminAnalyticsWorkIdParamsSchema,
      query: AdminAnalyticsDateRangeQuerySchema,
    }),
  )
  .output(AnalyticsWorkDetailOutputSchema);

const workChapters = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/analytics/works/{id}/chapters',
      inputStructure: 'detailed',
      summary: '分页查询单作品下章节阅读统计明细',
      tags: ['Admin / Analytics'],
    }),
  )
  .input(
    z.object({
      params: AdminAnalyticsWorkIdParamsSchema,
      query: AdminAnalyticsChaptersQuerySchema,
    }),
  )
  .output(AnalyticsWorkChaptersOutputSchema);

const rankings = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/analytics/rankings',
      inputStructure: 'detailed',
      summary: '查询首页热度排行榜（含综合热度分与兜底标识）',
      tags: ['Admin / Analytics'],
    }),
  )
  .input(
    z.object({
      query: AdminAnalyticsRankingsQuerySchema,
    }),
  )
  .output(AnalyticsHotRankingsOutputSchema);

export const adminAnalyticsContract = {
  overview,
  pulse,
  works,
  workDetail,
  workChapters,
  rankings,
};

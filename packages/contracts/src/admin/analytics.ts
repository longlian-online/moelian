import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  BeijingDateSchema,
  beijingDayStart,
  ContentTypeSchema,
  createPaginatedSchema,
  createPositiveIntParamSchema,
  DAY_MS,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  SortOrderSchema,
} from '../common/index.ts';

const BaseAnalyticsFilterSchema = z.object({
  start: BeijingDateSchema,
  end: BeijingDateSchema,
  contentType: ContentTypeSchema.optional(),
});

const applyDateRangeCheck = <T extends z.ZodType<{ start: string; end: string }>>(schema: T) =>
  schema
    .refine((value) => value.start <= value.end, '开始日期不能晚于结束日期')
    .refine(
      (value) =>
        beijingDayStart(value.end).getTime() - beijingDayStart(value.start).getTime() <
        366 * DAY_MS,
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
  'no',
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

export const AdminAnalyticsQuerySchema = applyDateRangeCheck(BaseAnalyticsFilterSchema);
export type AdminAnalyticsQuery = z.infer<typeof AdminAnalyticsQuerySchema>;

export const AdminAnalyticsWorksQuerySchema = applyDateRangeCheck(
  BaseAnalyticsFilterSchema.extend({
    ...paginationShape,
    sort: AnalyticsWorkSortKeySchema.optional(),
  }),
);
export type AdminAnalyticsWorksQuery = z.infer<typeof AdminAnalyticsWorksQuerySchema>;

export const AdminAnalyticsChaptersQuerySchema = applyDateRangeCheck(
  BaseAnalyticsFilterSchema.extend({
    ...paginationShape,
    sort: AnalyticsChapterSortKeySchema.optional(),
  }),
);
export type AdminAnalyticsChaptersQuery = z.infer<typeof AdminAnalyticsChaptersQuerySchema>;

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

export const AnalyticsDaySchema = AnalyticsMetricsSchema.extend({
  date: BeijingDateSchema,
  averageStayMs: z.number().nonnegative().nullable(),
});
export type AnalyticsDay = z.infer<typeof AnalyticsDaySchema>;

export const AnalyticsOverviewOutputSchema = z.object({
  overview: AnalyticsMetricsSchema.extend({
    averageStayMs: z.number().nonnegative().nullable(),
  }),
  trend: z.array(AnalyticsDaySchema),
});
export type AnalyticsOverviewOutput = z.infer<typeof AnalyticsOverviewOutputSchema>;

export const AnalyticsWorkSummarySchema = AnalyticsMetricsSchema.extend({
  id: PositiveIntIdSchema,
  title: z.string(),
  contentType: ContentTypeSchema,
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
  trend: z.array(AnalyticsDaySchema),
});
export type AnalyticsWorkDetailOutput = z.infer<typeof AnalyticsWorkDetailOutputSchema>;

export const AnalyticsChapterRankItemSchema = AnalyticsMetricsSchema.extend({
  id: PositiveIntIdSchema,
  title: z.string(),
  no: z.number().int(),
});
export type AnalyticsChapterRankItem = z.infer<typeof AnalyticsChapterRankItemSchema>;

export const AnalyticsWorkChaptersOutputSchema = createPaginatedSchema(
  AnalyticsChapterRankItemSchema,
);
export type AnalyticsWorkChaptersOutput = z.infer<typeof AnalyticsWorkChaptersOutputSchema>;

const overview = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/analytics/overview',
      inputStructure: 'detailed',
      summary: '查询全站阅读数据总览与按日趋势',
      tags: ['Admin / Analytics'],
    }),
  )
  .input(
    z.object({
      query: AdminAnalyticsQuerySchema,
    }),
  )
  .output(AnalyticsOverviewOutputSchema);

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
      query: AdminAnalyticsQuerySchema,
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

export const adminAnalyticsContract = {
  overview,
  works,
  workDetail,
  workChapters,
};

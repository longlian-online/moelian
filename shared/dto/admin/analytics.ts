import { z } from 'zod';

import { beijingDayStart, DAY_MS, formatBeijingDate } from '../../beijingDate';

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = beijingDayStart(value);
    return Number.isFinite(date.getTime()) && formatBeijingDate(date) === value;
  }, '日期无效');

const baseFilterShape = {
  start: day,
  end: day,
  type: z.enum(['Manga', 'Novel']).optional(),
};

const withDateRangeCheck = <T extends z.ZodRawShape>(shape: T) =>
  z
    .object(shape)
    .refine(
      (value) =>
        (value as { start: string; end: string }).start <=
        (value as { start: string; end: string }).end,
      '开始日期不能晚于结束日期',
    )
    .refine((value) => {
      const { start, end } = value as { start: string; end: string };
      return beijingDayStart(end).getTime() - beijingDayStart(start).getTime() < 366 * DAY_MS;
    }, '最多查询 366 天');

export const AnalyticsWorkSortKey = z.enum([
  'title',
  'type',
  'detailViews',
  'chapterViews',
  'completionRate',
  'shareClicks',
  'quoteClicks',
]);
export type AnalyticsWorkSortKey = z.infer<typeof AnalyticsWorkSortKey>;

export const AnalyticsChapterSortKey = z.enum([
  'no',
  'title',
  'chapterViews',
  'completions',
  'completionRate',
  'quoteClicks',
]);
export type AnalyticsChapterSortKey = z.infer<typeof AnalyticsChapterSortKey>;

const paginationShape = {
  page: z.coerce.number().int().min(1).max(2147483647).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  order: z.enum(['asc', 'desc']).optional(),
};

export const AnalyticsQuery = withDateRangeCheck(baseFilterShape);
export type AnalyticsQuery = z.infer<typeof AnalyticsQuery>;

export const AnalyticsWorksQuery = withDateRangeCheck({
  ...baseFilterShape,
  ...paginationShape,
  sort: AnalyticsWorkSortKey.optional(),
});
export type AnalyticsWorksQuery = z.infer<typeof AnalyticsWorksQuery>;

export const AnalyticsChaptersQuery = withDateRangeCheck({
  ...baseFilterShape,
  ...paginationShape,
  sort: AnalyticsChapterSortKey.optional(),
});
export type AnalyticsChaptersQuery = z.infer<typeof AnalyticsChaptersQuery>;

export const AnalyticsWorkParams = z.object({
  id: z.coerce.number().int().positive().max(2147483647),
});

export interface AnalyticsMetrics {
  detailViews: number;
  chapterViews: number;
  completions: number;
  attempts: number;
  completedAttempts: number;
  completionRate: number | null;
  shareClicks: number;
  quoteClicks: number;
}

export type AnalyticsDay = AnalyticsMetrics & {
  date: string;
  averageStayMs: number | null;
};

type AnalyticsWork = AnalyticsMetrics & {
  id: number;
  title: string;
  type: 'Manga' | 'Novel';
};

export interface AnalyticsDashboard {
  overview: AnalyticsMetrics & { averageStayMs: number | null };
  trend: Array<AnalyticsDay>;
}

export interface AnalyticsWorkList {
  items: Array<AnalyticsWork & { coverUrl: string | null }>;
  total: number;
}

export interface AnalyticsWorkDetail {
  work: AnalyticsWork;
  trend: Array<AnalyticsDay>;
}

export interface AnalyticsChapterList {
  items: Array<AnalyticsMetrics & { id: number; title: string; no: number }>;
  total: number;
}

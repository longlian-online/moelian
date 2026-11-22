import { z } from 'zod';

import { beijingDayStart, DAY_MS, formatBeijingDate } from '../../beijingDate';

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = beijingDayStart(value);
    return Number.isFinite(date.getTime()) && formatBeijingDate(date) === value;
  }, '日期无效');
export const AnalyticsQuery = z
  .object({
    start: day,
    end: day,
    type: z.enum(['Manga', 'Novel']).optional(),
  })
  .refine(({ start, end }) => start <= end, '开始日期不能晚于结束日期')
  .refine(
    ({ start, end }) =>
      beijingDayStart(end).getTime() - beijingDayStart(start).getTime() < 366 * DAY_MS,
    '最多查询 366 天',
  );
export type AnalyticsQuery = z.infer<typeof AnalyticsQuery>;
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
export type AnalyticsWork = AnalyticsMetrics & {
  id: number;
  title: string;
  type: 'Manga' | 'Novel';
};
export interface AnalyticsDashboard {
  overview: AnalyticsMetrics & { averageStayMs: number | null };
  trend: Array<AnalyticsDay>;
  works: Array<AnalyticsWork & { coverUrl: string | null }>;
}
export interface AnalyticsWorkDetail {
  work: AnalyticsWork;
  trend: Array<AnalyticsDay>;
  chapters: Array<AnalyticsMetrics & { id: number; title: string; no: number }>;
}

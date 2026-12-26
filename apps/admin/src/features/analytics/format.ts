import type { AnalyticsMetrics } from '@moelian/contracts/admin';

const SITE_DATE_FULL_LENGTH = 10;

export const clampCompletionRatePercent = (rate: number): number => {
  if (!Number.isFinite(rate)) {
    return 0;
  }
  return Math.min(100, Math.max(0, rate * 100));
};

export const formatCompletionRate = (rate: number | null): string => {
  if (rate === null || !Number.isFinite(rate)) {
    return '-';
  }
  return `${clampCompletionRatePercent(rate).toFixed(1)}%`;
};

export const formatMetricCount = (value: number): string => {
  const normalized = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  return normalized.toLocaleString('zh-CN');
};

export const formatShortSiteDate = (date: string): string =>
  date.length >= SITE_DATE_FULL_LENGTH ? date.slice(5, SITE_DATE_FULL_LENGTH) : date;

export const hasReadingTrendActivity = (
  days: Array<Pick<AnalyticsMetrics, 'detailViews' | 'chapterViews' | 'completions'>>,
): boolean =>
  days.some((day) => day.detailViews > 0 || day.chapterViews > 0 || day.completions > 0);

export const hasEngagementTrendActivity = (
  days: Array<Pick<AnalyticsMetrics, 'completionRate' | 'shareClicks' | 'quoteClicks'>>,
  isNovel: boolean,
): boolean =>
  days.some(
    (day) => day.completionRate !== null || day.shareClicks > 0 || (isNovel && day.quoteClicks > 0),
  );

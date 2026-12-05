import type { AnalyticsDay, AnalyticsMetrics } from '@moelian/contracts/admin';

const MS_PER_SECOND = 1_000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3_600;
const SITE_DATE_FULL_LENGTH = 10;

export const formatStayDuration = (ms: number | null): string => {
  if (ms === null || !Number.isFinite(ms) || ms < 0) {
    return '-';
  }
  if (ms < MS_PER_MINUTE) {
    return `${(ms / MS_PER_SECOND).toFixed(1)} 秒`;
  }
  const totalSeconds = Math.round(ms / MS_PER_SECOND);
  const hours = Math.floor(totalSeconds / SECONDS_PER_HOUR);
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE) % SECONDS_PER_MINUTE;
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  return `${hours > 0 ? `${hours}h` : ''}${minutes}min${seconds}s`;
};

export const formatStayAxisTick = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0s';
  }
  if (ms < MS_PER_MINUTE) {
    return `${Math.round(ms / MS_PER_SECOND)}s`;
  }
  return `${Number((ms / MS_PER_MINUTE).toFixed(1))}m`;
};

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
  days: ReadonlyArray<Pick<AnalyticsMetrics, 'detailViews' | 'chapterViews' | 'completions'>>,
): boolean =>
  days.some((day) => day.detailViews > 0 || day.chapterViews > 0 || day.completions > 0);

export const hasEngagementTrendActivity = (
  days: ReadonlyArray<Pick<AnalyticsMetrics, 'completionRate' | 'shareClicks' | 'quoteClicks'>>,
  isNovel: boolean,
): boolean =>
  days.some(
    (day) => day.completionRate !== null || day.shareClicks > 0 || (isNovel && day.quoteClicks > 0),
  );

export const hasTrendActivity = (
  days: ReadonlyArray<
    Pick<
      AnalyticsMetrics,
      'detailViews' | 'chapterViews' | 'completions' | 'shareClicks' | 'quoteClicks'
    >
  >,
): boolean =>
  days.some(
    (day) =>
      day.detailViews > 0 ||
      day.chapterViews > 0 ||
      day.completions > 0 ||
      day.shareClicks > 0 ||
      day.quoteClicks > 0,
  );

export const hasStayActivity = (
  days: ReadonlyArray<Pick<AnalyticsDay, 'averageStayMs'>>,
): boolean => days.some((day) => day.averageStayMs !== null && day.averageStayMs > 0);

import { DAY_MS, formatSiteDate, siteDayStart } from '@moelian/contracts/common';
import type { PublicWorkRankingPeriod } from '@moelian/contracts/public';

export const HOUR_MS = 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;

export const floorToUtcHour = (date: Date): Date =>
  new Date(Math.floor(date.getTime() / HOUR_MS) * HOUR_MS);

export const resolvePreviousStatHour = (runAt: Date): Date =>
  new Date(floorToUtcHour(runAt).getTime() - HOUR_MS);

export const siteDayStartOf = (date: Date): Date => siteDayStart(formatSiteDate(date));

export const resolvePreviousStatDay = (runAt: Date): Date =>
  new Date(siteDayStartOf(runAt).getTime() - DAY_MS);

export const siteWeekStartOf = (date: Date): Date => {
  const siteDate = formatSiteDate(date);
  const dayStart = siteDayStart(siteDate);
  const dayOfWeek = new Date(`${siteDate}T00:00:00.000Z`).getUTCDay();
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  return new Date(dayStart.getTime() - daysSinceMonday * DAY_MS);
};

export const resolvePreviousStatWeek = (runAt: Date): Date =>
  new Date(siteWeekStartOf(runAt).getTime() - WEEK_MS);

const siteMonthStartOf = (date: Date): Date => {
  const siteDate = formatSiteDate(date);
  return siteDayStart(`${siteDate.slice(0, 8)}01`);
};

export const resolveRankingPeriodStart = (period: PublicWorkRankingPeriod, now: Date): Date => {
  if (period === 'day') return siteDayStartOf(now);
  if (period === 'week') return siteWeekStartOf(now);
  return siteMonthStartOf(now);
};

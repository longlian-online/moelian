import { DAY_MS, formatSiteDateTime } from '@moelian/contracts/common';
import type {
  InstantInput,
  PublicRateLimitBudgetState,
  PublicRateLimitConfig,
} from '@moelian/contracts/common';

const HOUR_MS = 60 * 60 * 1_000;

export interface SiteHourDescriptor {
  hourBucket: string;
  dayBucket: string;
  hourNumber: number;
  label: string;
}

export interface SiteDayDescriptor {
  dayBucket: string;
  label: string;
  hourBuckets: Array<string>;
}

const parseSiteDateTimeSegments = (
  input: InstantInput,
): {
  year: string;
  month: string;
  day: string;
  hour: string;
} => {
  // formatSiteDateTime(input, 'minute') 固定输出 "YYYY-MM-DD HH:mm"（Asia/Shanghai）。
  const formatted = formatSiteDateTime(input, 'minute');
  return {
    year: formatted.slice(0, 4),
    month: formatted.slice(5, 7),
    day: formatted.slice(8, 10),
    hour: formatted.slice(11, 13),
  };
};

export const toSiteHourBucket = (input: InstantInput): string => {
  const { year, month, day, hour } = parseSiteDateTimeSegments(input);
  return `${year}${month}${day}${hour}`;
};

export const toSiteDayBucket = (input: InstantInput): string => {
  const { year, month, day } = parseSiteDateTimeSegments(input);
  return `${year}${month}${day}`;
};

export const buildLastHourDescriptors = (
  nowMs: number,
  count: number,
): Array<SiteHourDescriptor> => {
  const descriptors: Array<SiteHourDescriptor> = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const ts = nowMs - offset * HOUR_MS;
    const { year, month, day, hour } = parseSiteDateTimeSegments(ts);
    descriptors.push({
      hourBucket: `${year}${month}${day}${hour}`,
      dayBucket: `${year}${month}${day}`,
      hourNumber: Number(hour),
      label: `${hour}:00`,
    });
  }
  return descriptors;
};

export const buildLastDayDescriptors = (nowMs: number, count: number): Array<SiteDayDescriptor> => {
  const descriptors: Array<SiteDayDescriptor> = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const ts = nowMs - offset * DAY_MS;
    const { year, month, day } = parseSiteDateTimeSegments(ts);
    const dayBucket = `${year}${month}${day}`;
    const hourBuckets: Array<string> = [];
    for (let hour = 0; hour < 24; hour += 1) {
      hourBuckets.push(`${dayBucket}${String(hour).padStart(2, '0')}`);
    }
    descriptors.push({
      dayBucket,
      label: `${month}-${day}`,
      hourBuckets,
    });
  }
  return descriptors;
};

export const secondsUntilNextHour = (nowMs: number): number => {
  const remainderMs = HOUR_MS - (nowMs % HOUR_MS);
  return Math.max(1, Math.ceil(remainderMs / 1_000));
};

export const computePercentile = (values: ReadonlyArray<number>, percentile: number): number => {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].toSorted((left, right) => left - right);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[index] ?? 0);
};

export const resolveBudgetState = (
  config: PublicRateLimitConfig,
  currentHourRequests: number,
): PublicRateLimitBudgetState => {
  const budget = config.chapterGlobalBudget;
  if (!budget.enabled) {
    return 'disabled';
  }
  if (budget.hourlyHardLimit !== null && currentHourRequests >= budget.hourlyHardLimit) {
    return 'hard_blocked';
  }
  if (currentHourRequests >= budget.hourlySoftLimit) {
    return 'degraded';
  }
  return 'normal';
};

export const formatRateLimitConfigSummary = (config: PublicRateLimitConfig): string => {
  const chapterPart = config.chapterPerIp.enabled
    ? `章节 ${config.chapterPerIp.maxRequests} 话/${config.chapterPerIp.windowSeconds}s · 冷却 ${config.chapterPerIp.blockSeconds}s`
    : '章节单 IP 限流已关闭';
  const budgetPart = config.chapterGlobalBudget.enabled
    ? `全局软降级 ${config.chapterGlobalBudget.hourlySoftLimit}/h → ${config.chapterGlobalBudget.degradedPerIpLimit} 话` +
      (config.chapterGlobalBudget.hourlyHardLimit !== null
        ? ` · 硬顶 ${config.chapterGlobalBudget.hourlyHardLimit}/h`
        : ' · 无硬熔断')
    : '全局预算阀已关闭';
  return `${chapterPart}；${budgetPart}`;
};

export const parseNonNegativeInt = (raw: string | null | undefined): number => {
  if (typeof raw !== 'string' || raw.length === 0) {
    return 0;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return Math.trunc(parsed);
};

export const parseZSetWithScores = (
  raw: ReadonlyArray<string>,
): Array<{ member: string; score: number }> => {
  const items: Array<{ member: string; score: number }> = [];
  for (let index = 0; index + 1 < raw.length; index += 2) {
    const member = raw[index];
    const scoreRaw = raw[index + 1];
    if (!member) continue;
    const score = parseNonNegativeInt(scoreRaw);
    if (score > 0) {
      items.push({ member, score });
    }
  }
  return items;
};

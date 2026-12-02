import { z } from 'zod';

export const SITE_TIME_ZONE = 'Asia/Shanghai' as const;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const IsoDateTimeSchema = z.iso.datetime();

/** 毫秒时间戳、Date，或带显式时区偏移的 ISO 字符串（禁止传无偏移本地日期时间串）。 */
export type InstantInput = Date | string | number;
export type SiteDateTimePrecision = 'minute' | 'second';

// 仅作模块内部日期边界换算，由单测与 SITE_TIME_ZONE 交叉校验保持一致
const SITE_UTC_OFFSET = '+08:00';
const SITE_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const SITE_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: SITE_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

interface SiteDateTimeParts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

const toValidDate = (input: InstantInput): Date => {
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) {
    throw new RangeError('无效的时间值');
  }
  return date;
};

const extractSiteDateTimeParts = (date: Date): SiteDateTimeParts => {
  const parts: SiteDateTimeParts = {
    year: '',
    month: '',
    day: '',
    hour: '',
    minute: '',
    second: '',
  };
  for (const { type, value } of SITE_DATE_TIME_FORMATTER.formatToParts(date)) {
    if (
      type === 'year' ||
      type === 'month' ||
      type === 'day' ||
      type === 'hour' ||
      type === 'minute' ||
      type === 'second'
    ) {
      parts[type] = value;
    }
  }
  return parts;
};

export const formatSiteDate = (input: InstantInput): string => {
  const { year, month, day } = extractSiteDateTimeParts(toValidDate(input));
  return `${year}-${month}-${day}`;
};

export const formatSiteDateTime = (
  input: InstantInput,
  precision: SiteDateTimePrecision = 'second',
): string => {
  const { year, month, day, hour, minute, second } = extractSiteDateTimeParts(toValidDate(input));
  return precision === 'minute'
    ? `${year}-${month}-${day} ${hour}:${minute}`
    : `${year}-${month}-${day} ${hour}:${minute}:${second}`;
};

/** 返回站点自然日零点 UTC Date；不抛错校验，调用方须先经 SiteDateSchema / isValidSiteDate 校验。 */
export const siteDayStart = (day: string): Date => new Date(`${day}T00:00:00${SITE_UTC_OFFSET}`);

/** 返回左闭右开 UTC 区间 [start, end)（end 为 endDay 次日零点，供 >= / < 使用）；入参须先校验。 */
export const siteDayRange = (
  startDay: string,
  endDay: string = startDay,
): { readonly start: Date; readonly end: Date } => ({
  start: siteDayStart(startDay),
  end: new Date(siteDayStart(endDay).getTime() + DAY_MS),
});

export const isValidSiteDate = (value: string): boolean => {
  if (!SITE_DATE_PATTERN.test(value)) {
    return false;
  }
  const date = siteDayStart(value);
  return Number.isFinite(date.getTime()) && formatSiteDate(date) === value;
};

export const SiteDateSchema = z
  .string()
  .regex(SITE_DATE_PATTERN, '日期格式必须为 YYYY-MM-DD')
  .refine(isValidSiteDate, '日期无效');

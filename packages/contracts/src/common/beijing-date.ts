import { z } from 'zod';

export const DAY_MS = 24 * 60 * 60 * 1000;

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const BEIJING_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const formatBeijingDate = (date: Date): string =>
  new Date(date.getTime() + BEIJING_OFFSET_MS).toISOString().slice(0, 10);

export const beijingDayStart = (day: string): Date => new Date(`${day}T00:00:00+08:00`);

export const isValidBeijingDate = (value: string): boolean => {
  if (!BEIJING_DATE_PATTERN.test(value)) {
    return false;
  }
  const date = beijingDayStart(value);
  return Number.isFinite(date.getTime()) && formatBeijingDate(date) === value;
};

export const BeijingDateSchema = z
  .string()
  .regex(BEIJING_DATE_PATTERN, '日期格式必须为 YYYY-MM-DD')
  .refine(isValidBeijingDate, '日期无效');

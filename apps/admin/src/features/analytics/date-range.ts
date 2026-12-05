import { z } from 'zod';

import {
  AdminAnalyticsDateRangeQuerySchema,
  AnalyticsChapterSortKeySchema,
} from '@moelian/contracts/admin';
import {
  DAY_MS,
  formatSiteDate,
  PositiveIntIdParamSchema,
  SiteDateSchema,
  siteDayStart,
  SortOrderSchema,
} from '@moelian/contracts/common';

export const AnalyticsDatePresetSchema = z.enum(['7d', '30d', 'custom']);
export type AnalyticsDatePreset = z.infer<typeof AnalyticsDatePresetSchema>;

export interface SiteDateRange {
  readonly start: string;
  readonly end: string;
}

export interface ResolvedAnalyticsDateRange extends SiteDateRange {
  readonly preset: AnalyticsDatePreset;
}

export type CustomDateRangeValidationResult =
  | { readonly valid: true; readonly start: string; readonly end: string }
  | { readonly valid: false; readonly message: string };

export const DEFAULT_ANALYTICS_PRESET: AnalyticsDatePreset = '7d';

export const createAnalyticsDateRangeSearchFields = () => ({
  start: SiteDateSchema.optional().catch(undefined),
  end: SiteDateSchema.optional().catch(undefined),
});

export const toNormalizedDateSearchPatch = (
  range: ResolvedAnalyticsDateRange,
): {
  readonly preset: AnalyticsDatePreset;
  readonly start: string | undefined;
  readonly end: string | undefined;
} => ({
  preset: range.preset,
  start: range.preset === 'custom' ? range.start : undefined,
  end: range.preset === 'custom' ? range.end : undefined,
});

export const getRecentSiteDateRange = (days: 7 | 30, now: Date = new Date()): SiteDateRange => {
  const end = formatSiteDate(now);
  const start = formatSiteDate(siteDayStart(end).getTime() - (days - 1) * DAY_MS);
  return { start, end };
};

export const validateCustomDateRange = (
  start: string | undefined,
  end: string | undefined,
): CustomDateRangeValidationResult => {
  if (start === undefined || start.length === 0 || end === undefined || end.length === 0) {
    return { valid: false, message: '请选择完整的开始和结束日期' };
  }
  const parsed = AdminAnalyticsDateRangeQuerySchema.safeParse({ start, end });
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '日期范围无效';
    return { valid: false, message };
  }
  return { valid: true, start: parsed.data.start, end: parsed.data.end };
};

export const resolveAnalyticsDateRange = (
  input: {
    readonly preset?: AnalyticsDatePreset;
    readonly start?: string;
    readonly end?: string;
  },
  now: Date = new Date(),
): ResolvedAnalyticsDateRange => {
  if (input.preset === 'custom') {
    const validation = validateCustomDateRange(input.start, input.end);
    if (validation.valid) {
      return { preset: 'custom', start: validation.start, end: validation.end };
    }
    return { preset: DEFAULT_ANALYTICS_PRESET, ...getRecentSiteDateRange(7, now) };
  }
  if (input.preset === '30d') {
    return { preset: '30d', ...getRecentSiteDateRange(30, now) };
  }
  return { preset: DEFAULT_ANALYTICS_PRESET, ...getRecentSiteDateRange(7, now) };
};

const createWorkAnalyticsSearchFields = () => ({
  preset: AnalyticsDatePresetSchema.optional().catch(undefined),
  ...createAnalyticsDateRangeSearchFields(),
  analyticsSort: AnalyticsChapterSortKeySchema.optional().catch(undefined),
  analyticsOrder: SortOrderSchema.optional().catch(undefined),
  analyticsPage: PositiveIntIdParamSchema.optional().catch(undefined),
});

export const WorkAnalyticsSearchFields = createWorkAnalyticsSearchFields();

const WorkAnalyticsSearchSliceSchema = z.object(WorkAnalyticsSearchFields);
export type WorkAnalyticsSearch = z.infer<typeof WorkAnalyticsSearchSliceSchema>;

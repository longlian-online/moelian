import { z } from 'zod';

import {
  AnalyticsDatePresetSchema,
  createAnalyticsDateRangeSearchFields,
  DEFAULT_ANALYTICS_PRESET,
  toNormalizedDateSearchPatch,
} from '@/features/analytics/date-range';
import type { ResolvedAnalyticsDateRange } from '@/features/analytics/date-range';
import { WorkStudioSearchSchema } from '@/features/works/work-search-params';
import type { WorkStudioSearch } from '@/features/works/work-search-params';
import { AnalyticsWorkSortKeySchema } from '@moelian/contracts/admin';
import type { AnalyticsWorkSortKey } from '@moelian/contracts/admin';
import {
  ContentTypeSchema,
  LengthTypeSchema,
  PositiveIntIdParamSchema,
  SortOrder,
  SortOrderSchema,
} from '@moelian/contracts/common';

export const DEFAULT_OVERVIEW_SORT: AnalyticsWorkSortKey = 'chapterViews';
export const DEFAULT_OVERVIEW_ORDER: SortOrder = SortOrder.desc;
export const OVERVIEW_WORKS_PAGE_SIZE = 10;

const createOverviewSearchSchema = () =>
  z.object({
    preset:
      AnalyticsDatePresetSchema.default(DEFAULT_ANALYTICS_PRESET).catch(DEFAULT_ANALYTICS_PRESET),
    ...createAnalyticsDateRangeSearchFields(),
    contentType: ContentTypeSchema.optional().catch(undefined),
    lengthType: LengthTypeSchema.optional().catch(undefined),
    sort: AnalyticsWorkSortKeySchema.optional().catch(undefined),
    order: SortOrderSchema.optional().catch(undefined),
    page: PositiveIntIdParamSchema.optional().catch(undefined),
  });

export const OverviewSearchSchema = createOverviewSearchSchema();
export type OverviewSearch = z.infer<typeof OverviewSearchSchema>;

export const buildWorkAnalyticsLinkSearch = (range: ResolvedAnalyticsDateRange): WorkStudioSearch =>
  WorkStudioSearchSchema.parse({
    tab: 'analytics',
    ...toNormalizedDateSearchPatch(range),
  });

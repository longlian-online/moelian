import { z } from 'zod';

import {
  AnalyticsDatePresetSchema,
  createAnalyticsDateRangeSearchFields,
  DEFAULT_ANALYTICS_PRESET,
  resolveAnalyticsDateRange,
  toNormalizedDateSearchPatch,
} from '@/features/analytics/date-range';
import type { ResolvedAnalyticsDateRange } from '@/features/analytics/date-range';
import { WorkStudioSearchSchema } from '@/features/works/search';
import type { WorkStudioSearch } from '@/features/works/search';
import { orpc } from '@/lib/orpc/client';
import { createPageSearchSchema } from '@/lib/search-params';
import { AnalyticsWorkSortKeySchema } from '@moelian/contracts/admin';
import type { AnalyticsWorkSortKey } from '@moelian/contracts/admin';
import {
  ContentTypeSchema,
  LengthTypeSchema,
  SortOrder,
  SortOrderSchema,
} from '@moelian/contracts/common';

export const DEFAULT_OVERVIEW_SORT: AnalyticsWorkSortKey = 'chapterViews';
export const DEFAULT_OVERVIEW_ORDER: SortOrder = SortOrder.desc;
export const OVERVIEW_WORKS_PAGE_SIZE = 10;
const RECENT_FEEDBACK_LIMIT = 5;

export const OVERVIEW_SEARCH_DEFAULTS = {
  preset: DEFAULT_ANALYTICS_PRESET,
  sort: DEFAULT_OVERVIEW_SORT,
  order: DEFAULT_OVERVIEW_ORDER,
  page: 1,
} as const;

const createOverviewSearchSchema = () =>
  z.object({
    preset:
      AnalyticsDatePresetSchema.default(DEFAULT_ANALYTICS_PRESET).catch(DEFAULT_ANALYTICS_PRESET),
    ...createAnalyticsDateRangeSearchFields(),
    contentType: ContentTypeSchema.optional().catch(undefined),
    lengthType: LengthTypeSchema.optional().catch(undefined),
    sort: AnalyticsWorkSortKeySchema.default(DEFAULT_OVERVIEW_SORT).catch(DEFAULT_OVERVIEW_SORT),
    order: SortOrderSchema.default(DEFAULT_OVERVIEW_ORDER).catch(DEFAULT_OVERVIEW_ORDER),
    page: createPageSearchSchema(),
  });

export const OverviewSearchSchema = createOverviewSearchSchema();
export type OverviewSearch = z.infer<typeof OverviewSearchSchema>;

export const buildWorkAnalyticsLinkSearch = (range: ResolvedAnalyticsDateRange): WorkStudioSearch =>
  WorkStudioSearchSchema.parse({
    tab: 'analytics',
    ...toNormalizedDateSearchPatch(range),
  });

export const buildOverviewPageQueries = (search: OverviewSearch) => {
  const resolvedRange = resolveAnalyticsDateRange({
    preset: search.preset,
    start: search.start,
    end: search.end,
  });
  return {
    resolvedRange,
    overview: orpc.admin.analytics.overview.queryOptions({
      input: {
        query: {
          start: resolvedRange.start,
          end: resolvedRange.end,
          contentType: search.contentType,
          lengthType: search.lengthType,
        },
      },
    }),
    pulse: orpc.admin.analytics.pulse.queryOptions(),
    works: orpc.admin.analytics.works.queryOptions({
      input: {
        query: {
          start: resolvedRange.start,
          end: resolvedRange.end,
          contentType: search.contentType,
          lengthType: search.lengthType,
          sort: search.sort,
          order: search.order,
          page: search.page,
          limit: OVERVIEW_WORKS_PAGE_SIZE,
        },
      },
    }),
    recentFeedbacks: orpc.admin.feedbacks.list.queryOptions({
      input: {
        query: {
          page: 1,
          limit: RECENT_FEEDBACK_LIMIT,
        },
      },
    }),
  };
};

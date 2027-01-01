import { z } from 'zod';

import type { ResolvedAnalyticsDateRange } from '@/features/analytics/date-range';
import {
  AnalyticsDatePresetSchema,
  createAnalyticsDateRangeSearchFields,
  DEFAULT_ANALYTICS_PRESET,
  resolveAnalyticsDateRange,
  toNormalizedDateSearchPatch,
} from '@/features/analytics/date-range';
import type { WorkStudioSearch } from '@/features/works/search';
import { WorkStudioSearchSchema } from '@/features/works/search';
import { orpc } from '@/lib/orpc/client';
import { createPageSearchSchema } from '@/lib/search-params';
import type { AnalyticsWorkSortKey } from '@moelian/contracts/admin';
import { AnalyticsWorkSortKeySchema } from '@moelian/contracts/admin';
import type { WorkRankingPeriod } from '@moelian/contracts/common';
import {
  ContentTypeSchema,
  LengthTypeSchema,
  SortOrder,
  SortOrderSchema,
  WorkRankingPeriodSchema,
} from '@moelian/contracts/common';

const OVERVIEW_RANKING_VIEWS = ['reads', 'hot'] as const;
const OverviewRankingViewSchema = z.enum(OVERVIEW_RANKING_VIEWS);
export type OverviewRankingView = z.infer<typeof OverviewRankingViewSchema>;

export const DEFAULT_OVERVIEW_SORT: AnalyticsWorkSortKey = 'chapterViews';
export const DEFAULT_OVERVIEW_ORDER: SortOrder = SortOrder.desc;
const DEFAULT_OVERVIEW_RANKING_VIEW: OverviewRankingView = 'reads';
const DEFAULT_OVERVIEW_HOT_PERIOD: WorkRankingPeriod = 'day';
export const OVERVIEW_WORKS_PAGE_SIZE = 10;
const OVERVIEW_HOT_RANKING_LIMIT = 20;
const RECENT_FEEDBACK_LIMIT = 5;

export const OVERVIEW_SEARCH_DEFAULTS = {
  preset: DEFAULT_ANALYTICS_PRESET,
  sort: DEFAULT_OVERVIEW_SORT,
  order: DEFAULT_OVERVIEW_ORDER,
  page: 1,
  rankingView: DEFAULT_OVERVIEW_RANKING_VIEW,
  hotPeriod: DEFAULT_OVERVIEW_HOT_PERIOD,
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
    rankingView: OverviewRankingViewSchema.default(DEFAULT_OVERVIEW_RANKING_VIEW).catch(
      DEFAULT_OVERVIEW_RANKING_VIEW,
    ),
    hotPeriod: WorkRankingPeriodSchema.default(DEFAULT_OVERVIEW_HOT_PERIOD).catch(
      DEFAULT_OVERVIEW_HOT_PERIOD,
    ),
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
    hotRankings: orpc.admin.analytics.rankings.queryOptions({
      input: {
        query: {
          period: search.hotPeriod,
          contentType: search.contentType,
          limit: OVERVIEW_HOT_RANKING_LIMIT,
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

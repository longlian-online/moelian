import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
import { createPageSearchSchema } from '@/lib/search-params';
import { RecommendationMetricsRangeSchema } from '@moelian/contracts/admin';
import type { RecommendationMetricsRange } from '@moelian/contracts/admin';
import { RecommendationScopeSchema } from '@moelian/contracts/common';
import type { RecommendationScope } from '@moelian/contracts/common';

export const RECOMMENDATION_VERSIONS_PAGE_SIZE = 15;

const RECOMMENDATION_TABS = ['config', 'preview', 'versions', 'metrics'] as const;
const RecommendationTabSchema = z.enum(RECOMMENDATION_TABS);
export type RecommendationTab = z.infer<typeof RecommendationTabSchema>;

export const isRecommendationTab = (value: unknown): value is RecommendationTab =>
  RecommendationTabSchema.safeParse(value).success;

export const RECOMMENDATION_SEARCH_DEFAULTS: {
  readonly tab: RecommendationTab;
  readonly page: number;
  readonly metricsRange: RecommendationMetricsRange;
  readonly metricsScope: RecommendationScope;
} = {
  tab: 'config',
  page: 1,
  metricsRange: '7d',
  metricsScope: 'ALL',
};

const createRecommendationSearchSchema = () =>
  z.object({
    tab: RecommendationTabSchema.default(RECOMMENDATION_SEARCH_DEFAULTS.tab).catch(
      RECOMMENDATION_SEARCH_DEFAULTS.tab,
    ),
    page: createPageSearchSchema(),
    metricsRange: RecommendationMetricsRangeSchema.default(
      RECOMMENDATION_SEARCH_DEFAULTS.metricsRange,
    ).catch(RECOMMENDATION_SEARCH_DEFAULTS.metricsRange),
    metricsScope: RecommendationScopeSchema.default(
      RECOMMENDATION_SEARCH_DEFAULTS.metricsScope,
    ).catch(RECOMMENDATION_SEARCH_DEFAULTS.metricsScope),
  });

export const RecommendationSearchSchema = createRecommendationSearchSchema();

export type RecommendationSearch = z.infer<typeof RecommendationSearchSchema>;
export type RecommendationSearchInput = z.input<typeof RecommendationSearchSchema>;

export const buildRecommendationConfigQueryOptions = () =>
  orpc.admin.recommendations.getConfig.queryOptions();

export const buildRecommendationVersionsQueryOptions = (page: number) =>
  orpc.admin.recommendations.listVersions.queryOptions({
    input: {
      query: {
        page,
        limit: RECOMMENDATION_VERSIONS_PAGE_SIZE,
      },
    },
  });

export const buildRecommendationMetricsQueryOptions = (
  range: RecommendationMetricsRange,
  scope: RecommendationScope,
) =>
  orpc.admin.recommendations.getMetrics.queryOptions({
    input: {
      query: {
        range,
        scope,
      },
    },
  });

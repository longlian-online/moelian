import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
import { createPageSearchSchema } from '@/lib/search-params';

export const RECOMMENDATION_VERSIONS_PAGE_SIZE = 15;

const RECOMMENDATION_TABS = ['config', 'preview', 'versions'] as const;
const RecommendationTabSchema = z.enum(RECOMMENDATION_TABS);
export type RecommendationTab = z.infer<typeof RecommendationTabSchema>;

export const isRecommendationTab = (value: unknown): value is RecommendationTab =>
  RecommendationTabSchema.safeParse(value).success;

export const RECOMMENDATION_SEARCH_DEFAULTS: {
  readonly tab: RecommendationTab;
  readonly page: number;
} = {
  tab: 'config',
  page: 1,
};

const createRecommendationSearchSchema = () =>
  z.object({
    tab: RecommendationTabSchema.default(RECOMMENDATION_SEARCH_DEFAULTS.tab).catch(
      RECOMMENDATION_SEARCH_DEFAULTS.tab,
    ),
    page: createPageSearchSchema(),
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

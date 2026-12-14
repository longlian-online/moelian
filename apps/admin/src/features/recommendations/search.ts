import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
import { createPageSearchSchema } from '@/lib/search-params';

export const RECOMMENDATION_VERSIONS_PAGE_SIZE = 15;

const RECOMMENDATION_TABS = ['config', 'preview', 'versions'] as const;
export type RecommendationTab = (typeof RECOMMENDATION_TABS)[number];

export const RECOMMENDATION_SEARCH_DEFAULTS = {
  tab: 'config' as RecommendationTab,
  page: 1,
} as const;

const createRecommendationSearchSchema = () =>
  z.object({
    tab: z.enum(RECOMMENDATION_TABS).catch('config'),
    page: createPageSearchSchema(),
  });

export const RecommendationSearchSchema = createRecommendationSearchSchema();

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

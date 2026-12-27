import { createFileRoute, stripSearchParams } from '@tanstack/react-router';

import { RecommendationsPage } from '@/features/recommendations/RecommendationsPage';
import {
  buildRecommendationConfigQueryOptions,
  buildRecommendationMetricsQueryOptions,
  buildRecommendationVersionsQueryOptions,
  RECOMMENDATION_SEARCH_DEFAULTS,
  RecommendationSearchSchema,
} from '@/features/recommendations/search';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/recommendations')({
  validateSearch: RecommendationSearchSchema,
  search: {
    middlewares: [stripSearchParams(RECOMMENDATION_SEARCH_DEFAULTS)],
  },
  staticData: {
    title: '推荐配置',
    navPath: '/recommendations',
    transition: { kind: 'top', index: 3 },
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    warmQuery(context.queryClient, buildRecommendationConfigQueryOptions());
    if (deps.tab === 'versions') {
      warmQuery(context.queryClient, buildRecommendationVersionsQueryOptions(deps.page));
    } else if (deps.tab === 'metrics') {
      warmQuery(
        context.queryClient,
        buildRecommendationMetricsQueryOptions(deps.metricsRange, deps.metricsScope),
      );
    }
  },
  component: RecommendationsPage,
});

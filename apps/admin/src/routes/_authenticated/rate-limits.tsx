import { createFileRoute, stripSearchParams } from '@tanstack/react-router';

import { RateLimitPage } from '@/features/rate-limits/RateLimitPage';
import {
  buildRateLimitConfigQueryOptions,
  buildRateLimitMetricsQueryOptions,
  buildRateLimitVersionsQueryOptions,
  RATE_LIMIT_SEARCH_DEFAULTS,
  RateLimitSearchSchema,
} from '@/features/rate-limits/search';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/rate-limits')({
  validateSearch: RateLimitSearchSchema,
  search: {
    middlewares: [stripSearchParams(RATE_LIMIT_SEARCH_DEFAULTS)],
  },
  staticData: {
    title: '访问防护',
    navPath: '/rate-limits',
    transition: { kind: 'top', index: 7 },
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    warmQuery(context.queryClient, buildRateLimitConfigQueryOptions());
    warmQuery(context.queryClient, buildRateLimitMetricsQueryOptions('24h'));
    if (deps.tab === 'versions') {
      warmQuery(context.queryClient, buildRateLimitVersionsQueryOptions(deps.page));
    } else if (deps.tab === 'metrics' && deps.metricsRange !== '24h') {
      warmQuery(context.queryClient, buildRateLimitMetricsQueryOptions(deps.metricsRange));
    }
  },
  component: RateLimitPage,
});

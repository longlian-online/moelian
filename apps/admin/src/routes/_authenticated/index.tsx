import { createFileRoute, stripSearchParams } from '@tanstack/react-router';

import { OverviewPage } from '@/features/overview/OverviewPage';
import {
  buildOverviewPageQueries,
  OVERVIEW_SEARCH_DEFAULTS,
  OverviewSearchSchema,
} from '@/features/overview/search';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/')({
  validateSearch: OverviewSearchSchema,
  search: {
    middlewares: [stripSearchParams(OVERVIEW_SEARCH_DEFAULTS)],
  },
  staticData: {
    title: '今日书房',
    navPath: '/',
    transition: { kind: 'top', index: 0 },
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    const queries = buildOverviewPageQueries(deps);
    warmQuery(context.queryClient, queries.overview);
    warmQuery(context.queryClient, queries.pulse);
    warmQuery(context.queryClient, queries.works);
    if (deps.rankingView === 'hot') {
      warmQuery(context.queryClient, queries.hotRankings);
    }
    warmQuery(context.queryClient, queries.recentFeedbacks);
  },
  component: OverviewPage,
});

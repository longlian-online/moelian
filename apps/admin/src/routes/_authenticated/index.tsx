import { createFileRoute } from '@tanstack/react-router';

import { OverviewPage } from '@/features/overview/OverviewPage';
import { buildOverviewPageQueries, OverviewSearchSchema } from '@/features/overview/search';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/')({
  validateSearch: OverviewSearchSchema,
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
    warmQuery(context.queryClient, queries.recentFeedbacks);
  },
  component: OverviewPage,
});

import { createFileRoute, stripSearchParams } from '@tanstack/react-router';

import {
  buildWorksListQueryOptions,
  WORKS_LIST_SEARCH_DEFAULTS,
  WorksListSearchSchema,
} from '@/features/works/search';
import { WorksLibraryPage } from '@/features/works/WorksLibraryPage';
import { orpc } from '@/lib/orpc/client';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/works/')({
  validateSearch: WorksListSearchSchema,
  search: {
    middlewares: [stripSearchParams(WORKS_LIST_SEARCH_DEFAULTS)],
  },
  staticData: {
    title: '藏书室',
    navPath: '/works',
    transition: { kind: 'top', index: 1 },
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    warmQuery(context.queryClient, buildWorksListQueryOptions(deps));
    warmQuery(context.queryClient, orpc.admin.tags.listAll.queryOptions());
  },
  component: WorksLibraryPage,
});

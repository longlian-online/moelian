import { createFileRoute, stripSearchParams } from '@tanstack/react-router';

import { AdminsPage } from '@/features/admins/AdminsPage';
import {
  ADMINS_SEARCH_DEFAULTS,
  AdminsSearchSchema,
  buildActiveAdminsCountQueryOptions,
  buildAdminsListQueryOptions,
} from '@/features/admins/search';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/admins')({
  validateSearch: AdminsSearchSchema,
  search: {
    middlewares: [stripSearchParams(ADMINS_SEARCH_DEFAULTS)],
  },
  staticData: {
    title: '站务成员',
    navPath: '/admins',
    transition: { kind: 'top', index: 5 },
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    warmQuery(context.queryClient, buildAdminsListQueryOptions(deps));
    warmQuery(context.queryClient, buildActiveAdminsCountQueryOptions());
  },
  component: AdminsPage,
});

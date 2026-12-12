import { createFileRoute, stripSearchParams } from '@tanstack/react-router';

import {
  buildTagsListQueryOptions,
  TAGS_SEARCH_DEFAULTS,
  TagsSearchSchema,
} from '@/features/tags/search';
import { TagsPage } from '@/features/tags/TagsPage';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/tags')({
  validateSearch: TagsSearchSchema,
  search: {
    middlewares: [stripSearchParams(TAGS_SEARCH_DEFAULTS)],
  },
  staticData: {
    title: '标签策展墙',
    navPath: '/tags',
    transition: { kind: 'top', index: 2 },
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    warmQuery(context.queryClient, buildTagsListQueryOptions(deps));
  },
  component: TagsPage,
});

import { createFileRoute } from '@tanstack/react-router';

import { buildTagsListQueryOptions, tagsSearchSchema } from '@/features/tags/search';
import { TagsPage } from '@/features/tags/TagsPage';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/tags')({
  validateSearch: tagsSearchSchema,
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

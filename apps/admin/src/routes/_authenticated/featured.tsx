import { createFileRoute } from '@tanstack/react-router';

import { FeaturedPage } from '@/features/featured/FeaturedPage';
import {
  buildFeaturedCuratorsQueryOptions,
  buildFeaturedStateQueryOptions,
} from '@/features/featured/search';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/featured')({
  staticData: {
    title: '精选轮播',
    navPath: '/featured',
    transition: { kind: 'top', index: 4 },
  },
  loader: ({ context }) => {
    warmQuery(context.queryClient, buildFeaturedStateQueryOptions());
    warmQuery(context.queryClient, buildFeaturedCuratorsQueryOptions());
  },
  component: FeaturedPage,
});

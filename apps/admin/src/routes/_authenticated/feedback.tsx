import { createFileRoute, stripSearchParams } from '@tanstack/react-router';

import { FeedbackPage } from '@/features/feedback/FeedbackPage';
import {
  buildFeedbackListQueryOptions,
  FEEDBACK_SEARCH_DEFAULTS,
  FeedbackSearchSchema,
} from '@/features/feedback/search';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/feedback')({
  validateSearch: FeedbackSearchSchema,
  search: {
    middlewares: [stripSearchParams(FEEDBACK_SEARCH_DEFAULTS)],
  },
  staticData: {
    title: '读者来信',
    navPath: '/feedback',
    transition: { kind: 'top', index: 4 },
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    warmQuery(context.queryClient, buildFeedbackListQueryOptions(deps));
  },
  component: FeedbackPage,
});

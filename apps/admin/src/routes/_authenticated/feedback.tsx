import { createFileRoute } from '@tanstack/react-router';

import { FeedbackPage } from '@/features/feedback/FeedbackPage';
import { buildFeedbackListQueryOptions, feedbackSearchSchema } from '@/features/feedback/search';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/feedback')({
  validateSearch: feedbackSearchSchema,
  staticData: {
    title: '读者来信',
    navPath: '/feedback',
    transition: { kind: 'top', index: 3 },
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    warmQuery(context.queryClient, buildFeedbackListQueryOptions(deps));
  },
  component: FeedbackPage,
});

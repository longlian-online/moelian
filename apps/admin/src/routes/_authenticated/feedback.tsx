import { createFileRoute } from '@tanstack/react-router';

import { FeedbackPage } from '@/features/feedback/FeedbackPage';
import { feedbackSearchSchema } from '@/features/feedback/search';

export const Route = createFileRoute('/_authenticated/feedback')({
  validateSearch: feedbackSearchSchema,
  component: FeedbackPage,
});

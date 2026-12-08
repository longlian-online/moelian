import { createFileRoute } from '@tanstack/react-router';

import { StagingSearchSchema } from '@/features/staging/search';
import { StagingPage } from '@/features/staging/StagingPage';

export const Route = createFileRoute('/_authenticated/staging')({
  validateSearch: StagingSearchSchema,
  component: StagingPage,
});

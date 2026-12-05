import { createFileRoute } from '@tanstack/react-router';

import { WorkStudioSearchSchema } from '@/features/works/work-search-params';
import { WorkStudioPage } from '@/features/works/WorkStudioPage';

export const Route = createFileRoute('/_authenticated/works/$workId')({
  validateSearch: WorkStudioSearchSchema,
  component: WorkStudioPage,
});

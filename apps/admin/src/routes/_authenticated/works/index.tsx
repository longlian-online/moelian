import { createFileRoute } from '@tanstack/react-router';

import { WorksListSearchSchema } from '@/features/works/work-search-params';
import { WorksLibraryPage } from '@/features/works/WorksLibraryPage';

export const Route = createFileRoute('/_authenticated/works/')({
  validateSearch: WorksListSearchSchema,
  component: WorksLibraryPage,
});

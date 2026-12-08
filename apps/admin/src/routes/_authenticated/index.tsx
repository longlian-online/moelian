import { createFileRoute } from '@tanstack/react-router';

import { OverviewPage } from '@/features/overview/OverviewPage';
import { OverviewSearchSchema } from '@/features/overview/search';

export const Route = createFileRoute('/_authenticated/')({
  validateSearch: OverviewSearchSchema,
  component: OverviewPage,
});

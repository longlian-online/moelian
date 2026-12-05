import { createFileRoute } from '@tanstack/react-router';

import { WorkCreatePage } from '@/features/works/WorkCreatePage';

export const Route = createFileRoute('/_authenticated/works/new')({
  component: WorkCreatePage,
});

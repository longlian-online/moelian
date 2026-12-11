import { createFileRoute } from '@tanstack/react-router';

import { WorkCreatePage } from '@/features/works/WorkCreatePage';
import { orpc } from '@/lib/orpc/client';
import { warmQuery } from '@/lib/query-client';

export const Route = createFileRoute('/_authenticated/works/new')({
  staticData: {
    title: '新书入库',
    navPath: '/works',
    breadcrumb: { label: '藏书室', to: '/works' },
    transition: { kind: 'work-create' },
  },
  loader: ({ context }) => {
    warmQuery(context.queryClient, orpc.admin.tags.listAll.queryOptions());
  },
  component: WorkCreatePage,
});

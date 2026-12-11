import { createFileRoute } from '@tanstack/react-router';

import {
  buildWorkDetailQueryOptions,
  WorkStudioSearchSchema,
} from '@/features/works/work-search-params';
import { WorkStudioPage } from '@/features/works/WorkStudioPage';
import { warmQuery } from '@/lib/query-client';
import { PositiveIntIdParamSchema } from '@moelian/contracts/common';

export const Route = createFileRoute('/_authenticated/works/$workId')({
  validateSearch: WorkStudioSearchSchema,
  staticData: {
    title: '单作工作室',
    navPath: '/works',
    breadcrumb: { label: '藏书室', to: '/works' },
    transition: { kind: 'work-studio' },
  },
  loader: ({ context, params }) => {
    const parsed = PositiveIntIdParamSchema.safeParse(params.workId);
    if (!parsed.success) {
      return;
    }
    warmQuery(context.queryClient, buildWorkDetailQueryOptions(parsed.data));
  },
  component: WorkStudioPage,
});

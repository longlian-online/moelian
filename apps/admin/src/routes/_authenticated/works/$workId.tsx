import { createFileRoute, stripSearchParams } from '@tanstack/react-router';

import {
  buildWorkDetailQueryOptions,
  WORK_STUDIO_SEARCH_DEFAULTS,
  WorkStudioSearchSchema,
} from '@/features/works/search';
import { WorkStudioPage } from '@/features/works/WorkStudioPage';
import { warmQuery } from '@/lib/query-client';
import { PositiveIntIdParamSchema } from '@moelian/contracts/common';

export const Route = createFileRoute('/_authenticated/works/$workId')({
  validateSearch: WorkStudioSearchSchema,
  search: {
    middlewares: [stripSearchParams(WORK_STUDIO_SEARCH_DEFAULTS)],
  },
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

import { createFileRoute } from '@tanstack/react-router';

import { SubmissionPage } from '@/features/submissions/SubmissionPage';

export const Route = createFileRoute('/_authenticated/submissions')({
  staticData: { title: '投稿管理', navPath: '/submissions', transition: { kind: 'top', index: 5 } },
  component: SubmissionPage,
});

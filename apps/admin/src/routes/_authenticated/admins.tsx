import { createFileRoute } from '@tanstack/react-router';

import { AdminsPage } from '@/features/admins/AdminsPage';
import { adminsSearchSchema } from '@/features/admins/search';

export const Route = createFileRoute('/_authenticated/admins')({
  validateSearch: adminsSearchSchema,
  component: AdminsPage,
});

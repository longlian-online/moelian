import { z } from 'zod';

import { AdminListQuerySchema } from '@moelian/contracts/admin';
import { AccountStatusSchema } from '@moelian/contracts/common';

export const ADMINS_PAGE_LIMIT = 100;
export const ADMIN_SEARCH_MAX_LENGTH = AdminListQuerySchema.shape.q.unwrap().maxLength ?? 100;

const AdminStatusFilterSchema = z.union([z.literal('all'), AccountStatusSchema]);
export type AdminStatusFilter = z.infer<typeof AdminStatusFilterSchema>;

export const isAdminStatusFilter = (value: unknown): value is AdminStatusFilter =>
  AdminStatusFilterSchema.safeParse(value).success;

const createAdminsSearchSchema = () =>
  z.object({
    status: AdminStatusFilterSchema.catch('all'),
    q: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value !== undefined && value.length > 0 ? value : undefined))
      .pipe(AdminListQuerySchema.shape.q)
      .catch(undefined),
  });

export const adminsSearchSchema = createAdminsSearchSchema();

export type AdminsSearch = z.infer<typeof adminsSearchSchema>;

export const DEFAULT_ADMINS_SEARCH: AdminsSearch = adminsSearchSchema.parse({});

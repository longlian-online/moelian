import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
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

export const buildAdminsListQueryOptions = (search: AdminsSearch) =>
  orpc.admin.admins.list.queryOptions({
    input: {
      query: {
        page: 1,
        limit: ADMINS_PAGE_LIMIT,
        status: search.status === 'all' ? undefined : search.status,
        q: search.q,
      },
    },
  });

export const buildActiveAdminsCountQueryOptions = () =>
  orpc.admin.admins.list.queryOptions({
    input: {
      query: {
        page: 1,
        limit: 1,
        status: 'Active',
      },
    },
  });

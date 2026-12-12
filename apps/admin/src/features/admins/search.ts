import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
import { createOptionalQueryTextSchema } from '@/lib/search-params';
import { AdminListQuerySchema } from '@moelian/contracts/admin';
import { AccountStatusSchema } from '@moelian/contracts/common';

export const ADMINS_PAGE_LIMIT = 100;
export const ADMIN_SEARCH_MAX_LENGTH = AdminListQuerySchema.shape.q.unwrap().maxLength ?? 100;

const AdminStatusFilterSchema = z.union([z.literal('all'), AccountStatusSchema]);
export type AdminStatusFilter = z.infer<typeof AdminStatusFilterSchema>;

export const isAdminStatusFilter = (value: unknown): value is AdminStatusFilter =>
  AdminStatusFilterSchema.safeParse(value).success;

export const ADMINS_SEARCH_DEFAULTS = {
  status: 'all',
} as const;

const createAdminsSearchSchema = () =>
  z.object({
    status: AdminStatusFilterSchema.default(ADMINS_SEARCH_DEFAULTS.status).catch(
      ADMINS_SEARCH_DEFAULTS.status,
    ),
    q: createOptionalQueryTextSchema(AdminListQuerySchema.shape.q),
  });

export const AdminsSearchSchema = createAdminsSearchSchema();

export type AdminsSearch = z.infer<typeof AdminsSearchSchema>;
export type AdminsSearchInput = z.input<typeof AdminsSearchSchema>;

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

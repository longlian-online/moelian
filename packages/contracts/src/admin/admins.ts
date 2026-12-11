import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  AccountStatusSchema,
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  UsernameSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const AdminIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type AdminIdParams = z.infer<typeof AdminIdParamsSchema>;

export const AdminListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 100,
  maxLimit: 100,
})
  .extend({
    q: z.string().trim().min(1).max(100).optional(),
    status: AccountStatusSchema.optional(),
  })
  .strict();
export type AdminListQuery = z.infer<typeof AdminListQuerySchema>;

export const AdminListItemSchema = z.object({
  id: PositiveIntIdSchema,
  username: z.string(),
  nickname: z.string(),
  status: AccountStatusSchema,
  avatarUrl: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type AdminListItem = z.infer<typeof AdminListItemSchema>;

export const AdminListOutputSchema = createPaginatedSchema(AdminListItemSchema);
export type AdminListOutput = z.infer<typeof AdminListOutputSchema>;

export const AdminCreateBodySchema = z.object({
  username: UsernameSchema,
  nickname: z
    .string()
    .trim()
    .max(32, '昵称最多32个字符')
    .transform((value) => value || undefined)
    .optional(),
});
export type AdminCreateBody = z.infer<typeof AdminCreateBodySchema>;

export const AdminCreateOutputSchema = z.object({
  id: PositiveIntIdSchema,
  username: z.string(),
  nickname: z.string(),
  password: z.string(),
});
export type AdminCreateOutput = z.infer<typeof AdminCreateOutputSchema>;

export const AdminUpdateBodySchema = z.object({
  nickname: z.string().trim().min(1, '昵称不能为空').max(32, '昵称最多32个字符'),
});
export type AdminUpdateBody = z.infer<typeof AdminUpdateBodySchema>;

export const AdminUpdateStatusBodySchema = z.object({
  status: AccountStatusSchema,
});
export type AdminUpdateStatusBody = z.infer<typeof AdminUpdateStatusBodySchema>;

export const AdminResetPasswordOutputSchema = z.object({
  newPassword: z.string().min(1),
});
export type AdminResetPasswordOutput = z.infer<typeof AdminResetPasswordOutputSchema>;

const list = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/admins',
      inputStructure: 'detailed',
      summary: '分页查询后台管理员列表',
      tags: ['Admin / Admins'],
    }),
  )
  .input(
    z.object({
      query: AdminListQuerySchema,
    }),
  )
  .output(AdminListOutputSchema);

const create = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/admins',
      inputStructure: 'detailed',
      successStatus: 201,
      summary: '创建后台管理员',
      tags: ['Admin / Admins'],
    }),
  )
  .errors({
    USERNAME_CONFLICT: DOMAIN_ERRORS.USERNAME_CONFLICT,
  })
  .input(
    z.object({
      body: AdminCreateBodySchema,
    }),
  )
  .output(AdminCreateOutputSchema);

const update = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/admins/{id}',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '更新后台管理员昵称',
      tags: ['Admin / Admins'],
    }),
  )
  .input(
    z.object({
      params: AdminIdParamsSchema,
      body: AdminUpdateBodySchema,
    }),
  )
  .output(z.void());

const updateStatus = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/admins/{id}/status',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '更新后台管理员启禁用状态',
      tags: ['Admin / Admins'],
    }),
  )
  .errors({
    ADMIN_SELF_ACTION_FORBIDDEN: DOMAIN_ERRORS.ADMIN_SELF_ACTION_FORBIDDEN,
    LAST_ACTIVE_ADMIN_REQUIRED: DOMAIN_ERRORS.LAST_ACTIVE_ADMIN_REQUIRED,
  })
  .input(
    z.object({
      params: AdminIdParamsSchema,
      body: AdminUpdateStatusBodySchema,
    }),
  )
  .output(z.void());

const resetPassword = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/admins/{id}/reset-password',
      inputStructure: 'detailed',
      summary: '重置后台管理员密码',
      tags: ['Admin / Admins'],
    }),
  )
  .errors({
    ADMIN_SELF_ACTION_FORBIDDEN: DOMAIN_ERRORS.ADMIN_SELF_ACTION_FORBIDDEN,
  })
  .input(
    z.object({
      params: AdminIdParamsSchema,
    }),
  )
  .output(AdminResetPasswordOutputSchema);

const remove = adminBase
  .meta(
    openapi({
      method: 'DELETE',
      path: '/admin/admins/{id}',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '删除后台管理员',
      tags: ['Admin / Admins'],
    }),
  )
  .errors({
    ADMIN_SELF_ACTION_FORBIDDEN: DOMAIN_ERRORS.ADMIN_SELF_ACTION_FORBIDDEN,
    LAST_ACTIVE_ADMIN_REQUIRED: DOMAIN_ERRORS.LAST_ACTIVE_ADMIN_REQUIRED,
  })
  .input(
    z.object({
      params: AdminIdParamsSchema,
    }),
  )
  .output(z.void());

export const adminAdminsContract = {
  list,
  create,
  update,
  updateStatus,
  resetPassword,
  delete: remove,
};

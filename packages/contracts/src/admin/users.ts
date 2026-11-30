import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  RoleSchema,
  StatusSchema,
  UsernameSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const AdminUserIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type AdminUserIdParams = z.infer<typeof AdminUserIdParamsSchema>;

export const AdminUserListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 20,
  maxLimit: 100,
})
  .extend({
    id: PositiveIntIdParamSchema.optional(),
    username: z.string().min(1).optional(),
    nickname: z.string().min(1).optional(),
    role: RoleSchema.optional(),
    status: StatusSchema.optional(),
  })
  .strict();
export type AdminUserListQuery = z.infer<typeof AdminUserListQuerySchema>;

export const AdminUserListItemSchema = z.object({
  id: PositiveIntIdSchema,
  username: z.string(),
  nickname: z.string(),
  role: RoleSchema,
  status: StatusSchema,
  avatarUrl: z.string(),
  createdAt: IsoDateTimeSchema,
});
export type AdminUserListItem = z.infer<typeof AdminUserListItemSchema>;

export const AdminUserListOutputSchema = createPaginatedSchema(AdminUserListItemSchema);
export type AdminUserListOutput = z.infer<typeof AdminUserListOutputSchema>;

export const AdminUserCreateBodySchema = z.object({
  username: UsernameSchema,
  role: RoleSchema,
});
export type AdminUserCreateBody = z.infer<typeof AdminUserCreateBodySchema>;

export const AdminUserCreateOutputSchema = z.object({
  id: PositiveIntIdSchema,
  username: z.string(),
  nickname: z.string(),
  password: z.string(),
});
export type AdminUserCreateOutput = z.infer<typeof AdminUserCreateOutputSchema>;

export const AdminUserUpdateStatusBodySchema = z.object({
  status: StatusSchema,
});
export type AdminUserUpdateStatusBody = z.infer<typeof AdminUserUpdateStatusBodySchema>;

export const AdminUserResetPasswordOutputSchema = z.object({
  newPassword: z.string().min(1),
});
export type AdminUserResetPasswordOutput = z.infer<typeof AdminUserResetPasswordOutputSchema>;

const list = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/users',
      inputStructure: 'detailed',
      summary: '分页查询后台管理员列表',
      tags: ['Admin / Users'],
    }),
  )
  .input(
    z.object({
      query: AdminUserListQuerySchema,
    }),
  )
  .output(AdminUserListOutputSchema);

const create = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/users',
      inputStructure: 'detailed',
      successStatus: 201,
      summary: '创建后台管理员',
      tags: ['Admin / Users'],
    }),
  )
  .errors({
    USERNAME_CONFLICT: DOMAIN_ERRORS.USERNAME_CONFLICT,
  })
  .input(
    z.object({
      body: AdminUserCreateBodySchema,
    }),
  )
  .output(AdminUserCreateOutputSchema);

const updateStatus = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/users/{id}/status',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '更新后台管理员启禁用状态',
      tags: ['Admin / Users'],
    }),
  )
  .input(
    z.object({
      params: AdminUserIdParamsSchema,
      body: AdminUserUpdateStatusBodySchema,
    }),
  )
  .output(z.void());

const resetPassword = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/users/{id}/reset-password',
      inputStructure: 'detailed',
      summary: '重置后台管理员密码',
      tags: ['Admin / Users'],
    }),
  )
  .input(
    z.object({
      params: AdminUserIdParamsSchema,
    }),
  )
  .output(AdminUserResetPasswordOutputSchema);

const remove = adminBase
  .meta(
    openapi({
      method: 'DELETE',
      path: '/admin/users/{id}',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '删除后台管理员',
      tags: ['Admin / Users'],
    }),
  )
  .input(
    z.object({
      params: AdminUserIdParamsSchema,
    }),
  )
  .output(z.void());

export const adminUsersContract = {
  list,
  create,
  updateStatus,
  resetPassword,
  delete: remove,
};

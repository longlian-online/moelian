import { z } from 'zod';

import { PasswordSchema, PositiveIntIdSchema } from '../common/index.ts';

export const AuthLoginBodySchema = z.object({
  username: z.string().min(1, '用户名不能为空').max(18, '用户名不能超过18个字符'),
  password: z.string().min(1, '密码不能为空').max(32, '密码不能超过32个字符'),
});
export type AuthLoginBody = z.infer<typeof AuthLoginBodySchema>;

export const AuthAdminSchema = z.object({
  id: PositiveIntIdSchema,
  username: z.string().min(1),
  nickname: z.string().min(1),
  avatarUrl: z.string().nullable(),
});
export type AuthAdmin = z.infer<typeof AuthAdminSchema>;

export const AuthTokenResponseSchema = z.object({
  accessToken: z.string().min(1),
  admin: AuthAdminSchema,
});
export type AuthTokenResponse = z.infer<typeof AuthTokenResponseSchema>;

export const AuthUpdateProfileBodySchema = z.object({
  nickname: z.string().trim().min(1, '昵称不能为空').max(32, '昵称最多32个字符'),
  avatarId: PositiveIntIdSchema.nullable().optional(),
});
export type AuthUpdateProfileBody = z.infer<typeof AuthUpdateProfileBodySchema>;

export const AuthChangePasswordBodySchema = z.object({
  currentPassword: z.string().min(1, '当前密码不能为空').max(32, '当前密码不能超过32个字符'),
  newPassword: PasswordSchema,
});
export type AuthChangePasswordBody = z.infer<typeof AuthChangePasswordBodySchema>;

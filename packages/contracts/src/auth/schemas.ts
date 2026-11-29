import { z } from 'zod';

import { PasswordSchema, PositiveIntIdSchema, RoleSchema } from '../common/index.ts';

export const AuthLoginBodySchema = z.object({
  username: z.string().min(1, '用户名不能为空').max(18, '用户名不能超过18个字符'),
  password: z.string().min(1, '密码不能为空').max(32, '密码不能超过32个字符'),
});
export type AuthLoginBody = z.infer<typeof AuthLoginBodySchema>;

export const AuthUserSchema = z.object({
  id: PositiveIntIdSchema,
  username: z.string().min(1),
  nickname: z.string().min(1),
  role: RoleSchema,
  avatarUrl: z.string(),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const AuthTokenResponseSchema = z.object({
  accessToken: z.string().min(1),
  user: AuthUserSchema,
});
export type AuthTokenResponse = z.infer<typeof AuthTokenResponseSchema>;

export const AuthChangePasswordBodySchema = z.object({
  newPassword: PasswordSchema,
});
export type AuthChangePasswordBody = z.infer<typeof AuthChangePasswordBodySchema>;

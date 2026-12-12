import { z } from 'zod';

import { PositiveIntIdSchema } from '../common/index.ts';

export const UserEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('请输入有效的邮箱地址').max(254));

export const UserUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, '用户名至少 3 个字符')
  .max(24, '用户名最多 24 个字符')
  .regex(/^[a-z0-9_]+$/, '用户名只能包含英文字母、数字和下划线');

const UserLoginPasswordSchema = z
  .string()
  .min(1, '请输入密码')
  .regex(/^[\x21-\x7e]+$/, '密码只能包含英文字母、数字和半角符号，不能包含中文或空格')
  .max(64, '密码最多 64 个字符');

export const UserPasswordSchema = UserLoginPasswordSchema.min(8, '密码至少 8 个字符');

export const UserCodeBodySchema = z.object({
  email: UserEmailSchema,
  purpose: z.enum(['REGISTER', 'RESET_PASSWORD']).default('REGISTER'),
});
export type UserCodeBody = z.infer<typeof UserCodeBodySchema>;

export const UserRegisterBodySchema = z.object({
  username: UserUsernameSchema,
  email: UserEmailSchema,
  password: UserPasswordSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, '请输入 6 位邮箱验证码'),
});
export type UserRegisterBody = z.infer<typeof UserRegisterBodySchema>;

export const UserResetPasswordBodySchema = UserRegisterBodySchema.pick({
  email: true,
  code: true,
}).extend({ newPassword: UserPasswordSchema });
export type UserResetPasswordBody = z.infer<typeof UserResetPasswordBodySchema>;

export const UserChangePasswordBodySchema = z
  .object({
    currentPassword: UserLoginPasswordSchema,
    newPassword: UserPasswordSchema,
  })
  .refine((body) => body.currentPassword !== body.newPassword, {
    path: ['newPassword'],
    message: '新密码不能与原密码相同',
  });
export type UserChangePasswordBody = z.infer<typeof UserChangePasswordBodySchema>;

export const UserRegistrationCheckBodySchema = UserRegisterBodySchema.pick({
  username: true,
  email: true,
})
  .partial()
  .refine(
    ({ username, email }) => username !== undefined || email !== undefined,
    '请至少提供用户名或邮箱',
  );
export type UserRegistrationCheckBody = z.infer<typeof UserRegistrationCheckBodySchema>;

export const UserRegistrationConflictsSchema = z.object({
  username: z.boolean(),
  email: z.boolean(),
});
export type UserRegistrationConflicts = z.infer<typeof UserRegistrationConflictsSchema>;

export const UserLoginBodySchema = z.object({
  identifier: z.string().trim().toLowerCase().min(1, '请输入用户名或邮箱').max(254),
  password: UserLoginPasswordSchema,
});
export type UserLoginBody = z.infer<typeof UserLoginBodySchema>;

export const UserProfileSchema = z.object({
  id: PositiveIntIdSchema,
  username: z.string(),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

export const UserAuthResponseSchema = z.object({
  expiresIn: z.number().int().positive(),
  user: UserProfileSchema,
});
export type UserAuthResponse = z.infer<typeof UserAuthResponseSchema>;

export const UserCodeResponseSchema = z.object({
  requestId: z.uuid(),
  status: z.literal('PENDING'),

  resendAfterSeconds: z.number().int().positive(),
});
export type UserCodeResponse = z.infer<typeof UserCodeResponseSchema>;

export const UserCodeStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('PENDING') }),
  z.object({ status: z.literal('FAILED') }),
  z.object({ status: z.literal('PROCESSED') }),
  z.object({ status: z.literal('SENT'), delivery: z.enum(['file', 'smtp']) }),
]);
export type UserCodeStatus = z.infer<typeof UserCodeStatusSchema>;

import { z } from 'zod';

import { PositiveIntIdSchema } from '../common/index.ts';

const USER_USERNAME_PATTERN = /^[a-z0-9_]+$/;
const USER_PASSWORD_PATTERN = /^[\x21-\x7e]+$/;
const USER_VERIFICATION_CODE_PATTERN = /^\d{6}$/;
// oxlint-disable-next-line eslint/no-control-regex -- 显式拒绝 ASCII 控制字符进入用户昵称
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

export const USER_SESSION_COOKIE = 'moelian_user_session';
export const USER_COOKIE_PATH = '/user';

export const UserEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('请输入有效的邮箱地址').max(254, '邮箱地址过长'));

export const UserUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, '用户名至少 3 个字符')
  .max(24, '用户名最多 24 个字符')
  .regex(USER_USERNAME_PATTERN, '用户名只能包含英文字母、数字和下划线');

export const UserNicknameSchema = z
  .string()
  .trim()
  .min(1, '昵称不能为空')
  .max(24, '昵称最多 24 个字符')
  .refine((value) => !CONTROL_CHAR_PATTERN.test(value), '昵称不能包含控制字符');

const UserLoginPasswordSchema = z
  .string()
  .min(1, '请输入密码')
  .max(64, '密码最多 64 个字符')
  .regex(USER_PASSWORD_PATTERN, '密码只能包含英文字母、数字和半角符号，不能包含中文或空格');

export const UserPasswordSchema = UserLoginPasswordSchema.min(8, '密码至少 8 个字符');

export const UserCodePurposeSchema = z.enum(['register', 'reset_password']);
export type UserCodePurpose = z.infer<typeof UserCodePurposeSchema>;

export const UserVerificationCodeSchema = z
  .string()
  .trim()
  .regex(USER_VERIFICATION_CODE_PATTERN, '请输入 6 位数字验证码');

export const UserProfileSchema = z.object({
  id: PositiveIntIdSchema,
  username: z.string(),
  nickname: z.string(),
  email: z.string(),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

export const UserRegistrationConflictsSchema = z.object({
  username: z.boolean(),
  email: z.boolean(),
});
export type UserRegistrationConflicts = z.infer<typeof UserRegistrationConflictsSchema>;

export const UserCheckRegistrationBodySchema = z
  .object({
    username: UserUsernameSchema.optional(),
    email: UserEmailSchema.optional(),
  })
  .refine(
    ({ username, email }) => username !== undefined || email !== undefined,
    '请至少提供用户名或邮箱',
  );
export type UserCheckRegistrationBody = z.infer<typeof UserCheckRegistrationBodySchema>;

export const UserSendCodeBodySchema = z.object({
  email: UserEmailSchema,
  purpose: UserCodePurposeSchema.default('register'),
});
export type UserSendCodeBody = z.infer<typeof UserSendCodeBodySchema>;

export const UserSendCodeResponseSchema = z.object({
  resendAfterSeconds: z.number().int().positive(),
});
export type UserSendCodeResponse = z.infer<typeof UserSendCodeResponseSchema>;

export const UserRegisterBodySchema = z.object({
  username: UserUsernameSchema,
  email: UserEmailSchema,
  password: UserPasswordSchema,
  code: UserVerificationCodeSchema,
});
export type UserRegisterBody = z.infer<typeof UserRegisterBodySchema>;

export const UserLoginBodySchema = z.object({
  account: z.string().trim().toLowerCase().min(1, '请输入用户名或邮箱').max(254),
  password: UserLoginPasswordSchema,
});
export type UserLoginBody = z.infer<typeof UserLoginBodySchema>;

export const UserSessionResponseSchema = UserProfileSchema.nullable();
export type UserSessionResponse = z.infer<typeof UserSessionResponseSchema>;

export const UserResetPasswordBodySchema = z.object({
  email: UserEmailSchema,
  code: UserVerificationCodeSchema,
  newPassword: UserPasswordSchema,
});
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

export const UserUpdateProfileBodySchema = z.object({
  nickname: UserNicknameSchema,
});
export type UserUpdateProfileBody = z.infer<typeof UserUpdateProfileBodySchema>;

export const UserDeleteAccountBodySchema = z.object({
  currentPassword: UserLoginPasswordSchema,
});
export type UserDeleteAccountBody = z.infer<typeof UserDeleteAccountBodySchema>;

import { z } from 'zod';

import { IMAGE_COMPRESSION_PROFILES, PositiveIntIdSchema } from '../common/index.ts';

const USER_PASSWORD_PATTERN = /^[\x21-\x7e]+$/;
const USER_VERIFICATION_CODE_PATTERN = /^\d{6}$/;
// oxlint-disable-next-line eslint/no-control-regex -- 显式拒绝 ASCII 控制字符进入用户昵称
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

export const USER_SESSION_COOKIE = 'moelian_user_session';
export const USER_COOKIE_PATH = '/user';
export const USER_AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const USER_AVATAR_MIN_SIDE = 128;
export const USER_AVATAR_SIDE = IMAGE_COMPRESSION_PROFILES.userAvatar.width;

export const UserEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('邮箱格式不正确').max(254, '邮箱过长'));

export const UserNicknameSchema = z
  .string()
  .trim()
  .min(1, '请输入昵称')
  .max(24, '昵称最多 24 个字符')
  .refine((value) => !CONTROL_CHAR_PATTERN.test(value), '昵称包含无效字符');

const UserLoginPasswordSchema = z
  .string()
  .min(1, '请输入密码')
  .max(64, '密码最多 64 位')
  .regex(USER_PASSWORD_PATTERN, '仅支持字母、数字和英文符号');

export const UserPasswordSchema = UserLoginPasswordSchema.min(8, '密码至少 8 位');

export const UserCodePurposeSchema = z.enum(['register', 'reset_password']);
export type UserCodePurpose = z.infer<typeof UserCodePurposeSchema>;

export const UserVerificationCodeSchema = z
  .string()
  .trim()
  .regex(USER_VERIFICATION_CODE_PATTERN, '请输入 6 位验证码');

export const UserProfileSchema = z.object({
  id: PositiveIntIdSchema,
  nickname: z.string(),
  email: z.string(),
  canSubmit: z.boolean().optional(),
  avatarUrl: z.string().min(1).optional(),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

export const UserRegistrationConflictsSchema = z.object({
  email: z.boolean(),
});
export type UserRegistrationConflicts = z.infer<typeof UserRegistrationConflictsSchema>;

export const UserCheckRegistrationBodySchema = z.object({
  email: UserEmailSchema,
});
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
  email: UserEmailSchema,
  password: UserPasswordSchema,
  code: UserVerificationCodeSchema,
});
export type UserRegisterBody = z.infer<typeof UserRegisterBodySchema>;

export const UserLoginBodySchema = z.object({
  account: UserEmailSchema,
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
    message: '新密码不能与当前密码相同',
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

export const UserAvatarUploadBodySchema = z.strictObject({
  size: z.int().positive().lt(USER_AVATAR_MAX_BYTES),
  ext: z.enum(['webp', 'png']).optional(),
});
export type UserAvatarUploadBody = z.infer<typeof UserAvatarUploadBodySchema>;

export const UserAvatarUploadOutputSchema = z.object({
  id: PositiveIntIdSchema,
  url: z.string().min(1),
});
export type UserAvatarUploadOutput = z.infer<typeof UserAvatarUploadOutputSchema>;

export const UserAvatarUpdateBodySchema = z.strictObject({
  resourceId: PositiveIntIdSchema,
});
export type UserAvatarUpdateBody = z.infer<typeof UserAvatarUpdateBodySchema>;

export const UserAvatarUpdateOutputSchema = z.object({
  avatarUrl: z.string().min(1),
});
export type UserAvatarUpdateOutput = z.infer<typeof UserAvatarUpdateOutputSchema>;

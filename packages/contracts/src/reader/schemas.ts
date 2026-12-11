import { z } from 'zod';

import { PositiveIntIdSchema } from '../common/index.ts';

export const ReaderEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('请输入有效的邮箱地址').max(254));

export const ReaderUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, '用户名至少 3 个字符')
  .max(24, '用户名最多 24 个字符')
  .regex(/^[a-z0-9_]+$/, '用户名只能包含英文字母、数字和下划线');

const ReaderLoginPasswordSchema = z
  .string()
  .min(1, '请输入密码')
  .regex(/^[\x21-\x7e]+$/, '密码只能包含英文字母、数字和半角符号，不能包含中文或空格')
  .max(64, '密码最多 64 个字符');

export const ReaderPasswordSchema = ReaderLoginPasswordSchema.min(8, '密码至少 8 个字符');

export const ReaderCodeBodySchema = z.object({ email: ReaderEmailSchema });
export type ReaderCodeBody = z.infer<typeof ReaderCodeBodySchema>;

export const ReaderRegisterBodySchema = z.object({
  username: ReaderUsernameSchema,
  email: ReaderEmailSchema,
  password: ReaderPasswordSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, '请输入 6 位邮箱验证码'),
});
export type ReaderRegisterBody = z.infer<typeof ReaderRegisterBodySchema>;

export const ReaderRegistrationCheckBodySchema = ReaderRegisterBodySchema.pick({
  username: true,
  email: true,
})
  .partial()
  .refine(
    ({ username, email }) => username !== undefined || email !== undefined,
    '请至少提供用户名或邮箱',
  );
export type ReaderRegistrationCheckBody = z.infer<typeof ReaderRegistrationCheckBodySchema>;

export const ReaderRegistrationConflictsSchema = z.object({
  username: z.boolean(),
  email: z.boolean(),
});
export type ReaderRegistrationConflicts = z.infer<typeof ReaderRegistrationConflictsSchema>;

export const ReaderLoginBodySchema = z.object({
  identifier: z.string().trim().toLowerCase().min(1, '请输入用户名或邮箱').max(254),
  password: ReaderLoginPasswordSchema,
});
export type ReaderLoginBody = z.infer<typeof ReaderLoginBodySchema>;

export const ReaderProfileSchema = z.object({
  id: PositiveIntIdSchema,
  username: z.string(),
});
export type ReaderProfile = z.infer<typeof ReaderProfileSchema>;

export const ReaderAuthResponseSchema = z.object({
  token: z.string().min(1),
  reader: ReaderProfileSchema,
});
export type ReaderAuthResponse = z.infer<typeof ReaderAuthResponseSchema>;

export const ReaderCodeResponseSchema = z.object({
  delivery: z.enum(['file', 'smtp']),
  resendAfterSeconds: z.number().int().positive(),
});
export type ReaderCodeResponse = z.infer<typeof ReaderCodeResponseSchema>;

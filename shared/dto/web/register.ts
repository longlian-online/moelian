import { z } from 'zod';
import { SendRegisterCodeReq } from './email-code';
import { ReaderPasswordLoginReq } from '../session';
export const ReaderUsernameSchema = z.string().regex(/^[A-Za-z0-9_]{3,12}$/, '用户名需为3–12位字母、数字或下划线，区分大小写');

export const VerifyRegisterEmailReq = z.object({
  email: SendRegisterCodeReq.shape.email,
  code: z.string().regex(/^\d{6}$/, '请输入6位验证码'),
});
export type VerifyRegisterEmailReq = z.infer<typeof VerifyRegisterEmailReq>;
export const RegisterCredentialRes = z.object({
  credential: z.string().regex(/^[a-f0-9]{64}$/),
  expiresIn: z.number().int().positive(),
});
export type RegisterCredentialRes = z.infer<typeof RegisterCredentialRes>;

export const RegisterReq = z.object({
  email: SendRegisterCodeReq.shape.email,
  credential: RegisterCredentialRes.shape.credential,
  username: ReaderUsernameSchema,
  password: ReaderPasswordLoginReq.shape.password
    .min(8, '密码至少需要8个字符')
    .regex(/^\S+$/, '密码不能包含空格或其他空白字符')
    .regex(/[A-Za-z]/, '密码至少包含一个英文字母')
    .regex(/[0-9]/, '密码至少包含一个数字'),
});

export type RegisterReq = z.infer<typeof RegisterReq>;

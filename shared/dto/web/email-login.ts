import { z } from 'zod';
import { SendRegisterCodeReq } from './email-code';

export const SendLoginCodeReq = SendRegisterCodeReq;
export type SendLoginCodeReq = z.infer<typeof SendLoginCodeReq>;

export const EmailLoginReq = z.object({
  email: SendRegisterCodeReq.shape.email,
  code: z.string().regex(/^\d{6}$/, '请输入6位验证码'),
});
export type EmailLoginReq = z.infer<typeof EmailLoginReq>;

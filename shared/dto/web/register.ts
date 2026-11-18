import { z } from 'zod';
import { UsernameSchema } from '#shared/dto/user';
import { SendRegisterCodeReq } from './email-code';

export const RegisterReq = z.object({
  email: SendRegisterCodeReq.shape.email,
  code: z.string().regex(/^\d{6}$/, '请输入6位验证码'),
  username: UsernameSchema,
  password: z.string()
    .min(8, '密码至少需要8个字符')
    .max(64, '密码不能超过64个字符')
    .regex(/^\S+$/, '密码不能包含空格或其他空白字符')
    .regex(/[A-Za-z]/, '密码至少包含一个英文字母')
    .regex(/[0-9]/, '密码至少包含一个数字'),
});

export type RegisterReq = z.infer<typeof RegisterReq>;

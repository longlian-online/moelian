import { z } from 'zod';

export const SendRegisterCodeReq = z.object({
  email: z.string().trim().max(254, '邮箱不能超过254个字符').email('请输入有效的邮箱地址'),
});

export type SendRegisterCodeReq = z.infer<typeof SendRegisterCodeReq>;

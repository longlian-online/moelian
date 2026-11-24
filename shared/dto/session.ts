import { z } from "zod";
import type { Role } from "~/server/lib/prisma";

export const SessionCreateReq = z.object({
  username: z
    .string()
    .min(1, "用户名不能为空")
    .max(18, "用户名不能超过18个字符"),
  password: z
    .string()
    .min(1, "密码不能为空")
    .max(64, "密码不能超过64个字符")
});

export type SessionCreateRes = {
  accountType: 'admin',
  id: number,
  nickname: string,
  role: Role
  avatar: string
}


export const ReaderPasswordLoginReq = SessionCreateReq.extend({
  password: SessionCreateReq.shape.password
    .refine(value => !/[^\x21-\x7E]/.test(value), '密码不能包含中文或中文符号，请使用英文字母、数字和英文符号')
    .refine(
      value => new TextEncoder().encode(value).length <= 72,
      '密码编码后不能超过72字节，超长旧密码请使用邮箱验证码登录',
    ),
});
export type ReaderPasswordLoginReq = z.infer<typeof ReaderPasswordLoginReq>;
export type ReaderSessionRes = {
  id: number;
  username: string;
  accountType: 'reader';
};



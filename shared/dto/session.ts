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

export const ReaderPasswordLoginReq = SessionCreateReq;
export type ReaderPasswordLoginReq = z.infer<typeof ReaderPasswordLoginReq>;
export type ReaderSessionRes = {
  id: number;
  username: string;
  accountType: 'reader';
};



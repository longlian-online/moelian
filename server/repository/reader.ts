import { prisma } from '~/server/lib/prisma';

// PostgreSQL 的 email / username 唯一约束是跨存储故障与并发的最终防线。
export const createReader = (input: { email: string; username: string; passwordHash: string }) => prisma.reader.create({
  data: { email: input.email, username: input.username, password: input.passwordHash, status: 'Enable', last_login: new Date() },
  select: { id: true, username: true },
});

export const findReaderByEmail = (email: string) => prisma.reader.findFirst({
  where: { email, deleted_at: null }, select: { id: true },
});

// 登录发码需区分未注册、停用和软删除，不返回密码等无关字段。
export const findReaderLoginStatusByEmail = (email: string) => prisma.reader.findUnique({
  where: { email }, select: { id: true, status: true, deleted_at: true },
});

export const findEnabledReaderByEmail = (email: string) => prisma.reader.findFirst({
  where: { email, deleted_at: null, status: 'Enable' }, select: { id: true },
});

export const findReaderByUsername = (username: string) => prisma.reader.findFirst({
  where: { username, deleted_at: null },
});

export const recordReaderLogin = (id: number, now: Date) => prisma.reader.updateMany({
  where: { id, deleted_at: null, status: 'Enable' }, data: { last_login: now },
});

export const findEnabledReaderById = (id: number) => prisma.reader.findFirst({
  where: { id, deleted_at: null, status: 'Enable' }, select: { id: true, username: true },
});

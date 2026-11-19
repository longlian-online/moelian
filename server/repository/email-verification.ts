import { useDB } from '~/server/utils/db';
import { Status } from '~/server/lib/prisma';

export type EmailCodePurpose = 'register' | 'login';
const PURPOSE: EmailCodePurpose = 'register';

export async function completeRegisterCode(email: string, token: string, hash: string, now: Date, purpose: EmailCodePurpose = PURPOSE, ttlSeconds = 600): Promise<boolean> {
  const row = await useDB().emailVerificationCode.upsert({
    where: { email_purpose: { email, purpose } },
    create: {
      email, purpose, code_hash: hash, expires_at: new Date(now.getTime() + ttlSeconds * 1000),
      last_sent_at: now, attempts: 0,
    },
    update: {
      code_hash: hash, expires_at: new Date(now.getTime() + ttlSeconds * 1000),      last_sent_at: now, attempts: 0,
    },
    select: { id: true },
  });
  return Boolean(row.id);
}

export async function releaseRegisterCode(email: string, token: string, purpose: EmailCodePurpose = PURPOSE): Promise<void> {
  void email;
  void token;
  void purpose;
}

export async function consumeLoginCode(input: {
  email: string; now: Date; verifyHash: (storedHash: string) => boolean;
}): Promise<{ kind: 'invalid' } | { kind: 'valid'; user: { id: number; username: string } }> {
  return useDB().$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: number; code_hash: string | null; expires_at: Date | null; attempts: number; pending_token: string | null }[]>`
      SELECT "id", "code_hash", "expires_at", "attempts", "pending_token"
      FROM "EmailVerificationCode"
      WHERE "email" = ${input.email} AND "purpose" = 'login'
      FOR UPDATE
    `;
    const record = rows[0];
    if (!record || !record.code_hash || !record.expires_at ||
        record.expires_at <= input.now || record.attempts >= 5 || record.pending_token) {
      return { kind: 'invalid' };
    }
    if (!input.verifyHash(record.code_hash)) {
      await tx.emailVerificationCode.update({
        where: { id: record.id }, data: { attempts: { increment: 1 } },
      });
      return { kind: 'invalid' };
    }
    const user = await tx.reader.findFirst({
      where: { email: input.email, status: Status.Enable, deleted_at: null },
      select: { id: true, username: true },
    });
    if (!user) return { kind: 'invalid' };
    await tx.reader.update({ where: { id: user.id }, data: { last_login: input.now } });
    await tx.emailVerificationCode.delete({ where: { id: record.id } });
    return { kind: 'valid', user };
  });
}

export async function consumeRegisterCode(input: {
  email: string; now: Date; verifyHash: (storedHash: string) => boolean;
}): Promise<boolean> {
  return useDB().$transaction(async (tx) => {
    // 行锁使同一验证码的并发校验串行化；错误次数在事务提交后生效。
    const rows = await tx.$queryRaw<{ id: number; code_hash: string | null; expires_at: Date | null; attempts: number; pending_token: string | null }[]>`
      SELECT "id", "code_hash", "expires_at", "attempts", "pending_token"
      FROM "EmailVerificationCode"
      WHERE "email" = ${input.email} AND "purpose" = ${PURPOSE}
      FOR UPDATE
    `;
    const record = rows[0];
    if (!record || !record.code_hash || !record.expires_at ||
        record.expires_at <= input.now || record.attempts >= 5 || record.pending_token) {
      return false;
    }
    if (!input.verifyHash(record.code_hash)) {
      await tx.emailVerificationCode.update({
        where: { id: record.id }, data: { attempts: { increment: 1 } },
      });
      return false;
    }
    await tx.emailVerificationCode.delete({ where: { id: record.id } });
    return true;
  });
}

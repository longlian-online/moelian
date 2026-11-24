import { useDB } from '~/server/utils/db';
import { Status } from '~/server/lib/prisma';

export type EmailCodePurpose = 'register' | 'login' | 'reset';
const PURPOSE: EmailCodePurpose = 'register';

// 数据库先取得发送预留。旧请求即使在 Redis 租约过期后恢复，也不能覆盖新请求的结果。
export async function reserveEmailVerificationCode(email: string, token: string, purpose: EmailCodePurpose, leaseSeconds: number): Promise<boolean> {
  const rows = await useDB().$queryRaw<{ id: number }[]>`
    INSERT INTO "EmailVerificationCode" ("email", "purpose", "pending_token", "pending_until")
    VALUES (${email}, ${purpose}, ${token},
      (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') + ${leaseSeconds} * INTERVAL '1 second')
    ON CONFLICT ("email", "purpose") DO UPDATE
    SET "pending_token" = EXCLUDED."pending_token", "pending_until" = EXCLUDED."pending_until"
    WHERE "EmailVerificationCode"."pending_token" IS NULL
       OR "EmailVerificationCode"."pending_until" IS NULL
       OR "EmailVerificationCode"."pending_until" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
    RETURNING "id"
  `;
  return rows.length === 1;
}

export async function saveEmailVerificationCode(email: string, token: string, hash: string, purpose: EmailCodePurpose, ttlSeconds = 600): Promise<boolean> {
  // 比对预留和写入新码在同一条 SQL 内完成，不能用跨 Redis/PG 的先查后写代替。
  const rows = await useDB().$queryRaw<{ id: number }[]>`
    UPDATE "EmailVerificationCode"
    SET "code_hash" = ${hash},
        "expires_at" = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') + ${ttlSeconds} * INTERVAL '1 second',
        "last_sent_at" = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
        "attempts" = 0, "pending_token" = NULL, "pending_until" = NULL
    WHERE "email" = ${email} AND "purpose" = ${purpose} AND "pending_token" = ${token}
      AND "pending_until" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
    RETURNING "id"
  `;
  return rows.length === 1;
}

export async function releaseEmailVerificationCode(email: string, token: string, purpose: EmailCodePurpose): Promise<void> {
  await useDB().$queryRaw`
    UPDATE "EmailVerificationCode" SET "pending_token" = NULL, "pending_until" = NULL
    WHERE "email" = ${email} AND "purpose" = ${purpose} AND "pending_token" = ${token}
    RETURNING "id"
  `;
}

async function consumeReaderCode(input: {
  email: string; now: Date; verifyHash: (storedHash: string) => boolean;
}, purpose: 'login' | 'reset'): Promise<{ kind: 'invalid' } | { kind: 'valid'; user: { id: number; username: string; session_version: number } }> {
  return useDB().$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: number; code_hash: string | null; expires_at: Date | null; attempts: number; pending_token: string | null; pending_until: Date | null }[]>`
      SELECT "id", "code_hash", "expires_at", "attempts", "pending_token", "pending_until"
      FROM "EmailVerificationCode"
      WHERE "email" = ${input.email} AND "purpose" = ${purpose}
      FOR UPDATE
    `;
    const record = rows[0];
    if (!record || !record.code_hash || !record.expires_at ||
        record.expires_at <= input.now || record.attempts >= 5 ||
        (record.pending_token && record.pending_until && record.pending_until > input.now)) {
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
      select: { id: true, username: true, session_version: true },
    });
    if (!user) return { kind: 'invalid' };
    if (purpose === 'login') await tx.reader.update({ where: { id: user.id }, data: { last_login: input.now } });
    await tx.emailVerificationCode.delete({ where: { id: record.id } });
    return { kind: 'valid', user };
  });
}

export const consumeLoginCode = (input: Parameters<typeof consumeReaderCode>[0]) => consumeReaderCode(input, 'login');
export const consumeResetCode = (input: Parameters<typeof consumeReaderCode>[0]) => consumeReaderCode(input, 'reset');

export async function consumeRegisterCode(input: {
  email: string; now: Date; verifyHash: (storedHash: string) => boolean;
}): Promise<boolean> {
  return useDB().$transaction(async (tx) => {
    // 行锁使同一验证码的并发校验串行化；错误次数在事务提交后生效。
    const rows = await tx.$queryRaw<{ id: number; code_hash: string | null; expires_at: Date | null; attempts: number; pending_token: string | null; pending_until: Date | null }[]>`
      SELECT "id", "code_hash", "expires_at", "attempts", "pending_token", "pending_until"
      FROM "EmailVerificationCode"
      WHERE "email" = ${input.email} AND "purpose" = ${PURPOSE}
      FOR UPDATE
    `;
    const record = rows[0];
    if (!record || !record.code_hash || !record.expires_at ||
        record.expires_at <= input.now || record.attempts >= 5 ||
        (record.pending_token && record.pending_until && record.pending_until > input.now)) {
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

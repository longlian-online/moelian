import { useDB } from '~/server/utils/db';
import { Role, Status } from '~/server/lib/prisma';

const PURPOSE = 'register';

export async function reserveRegisterCode(email: string, token: string, now: Date): Promise<boolean> {
  const db = useDB();
  await db.$executeRaw`
    INSERT INTO "EmailVerificationCode" ("email", "purpose", "window_start_at", "created_at")
    VALUES (${email}, ${PURPOSE}, ${now}, ${now})
    ON CONFLICT ("email", "purpose") DO NOTHING
  `;
  const reserved = await db.$queryRaw<{ id: number }[]>`
    UPDATE "EmailVerificationCode"
    SET "pending_token" = ${token}, "pending_until" = ${new Date(now.getTime() + 60_000)}
    WHERE "email" = ${email} AND "purpose" = ${PURPOSE}
      AND ("pending_until" IS NULL OR "pending_until" <= ${now})
      AND ("last_sent_at" IS NULL OR "last_sent_at" <= ${new Date(now.getTime() - 60_000)})
      AND ("window_start_at" <= ${new Date(now.getTime() - 86_400_000)} OR "send_count" < 10)
    RETURNING "id"
  `;
  return reserved.length === 1;
}

export async function completeRegisterCode(email: string, token: string, hash: string, now: Date): Promise<boolean> {
  const completed = await useDB().$queryRaw<{ id: number }[]>`
    UPDATE "EmailVerificationCode"
    SET "code_hash" = ${hash}, "expires_at" = ${new Date(now.getTime() + 600_000)},
        "last_sent_at" = ${now}, "attempts" = 0,
        "send_count" = CASE WHEN "window_start_at" <= ${new Date(now.getTime() - 86_400_000)} THEN 1 ELSE "send_count" + 1 END,
        "window_start_at" = CASE WHEN "window_start_at" <= ${new Date(now.getTime() - 86_400_000)} THEN ${now} ELSE "window_start_at" END,
        "pending_token" = NULL, "pending_until" = NULL
    WHERE "email" = ${email} AND "purpose" = ${PURPOSE}
      AND "pending_token" = ${token} AND "pending_until" > ${now}
      AND NOT EXISTS (SELECT 1 FROM "User" WHERE "email" = ${email})
    RETURNING "id"
  `;
  return completed.length === 1;
}

export async function releaseRegisterCode(email: string, token: string): Promise<void> {
  await useDB().emailVerificationCode.updateMany({
    where: { email, purpose: PURPOSE, pending_token: token },
    data: { pending_token: null, pending_until: null },
  });
}

export type RegisterResult =
  | { kind: 'invalid' }
  | { kind: 'created'; user: { id: number; nickname: string; role: Role } };

export async function createUserWithCode(input: {
  email: string; username: string; passwordHash: string;
  now: Date; verifyHash: (storedHash: string) => boolean;
}): Promise<RegisterResult> {
  return useDB().$transaction(async (tx) => {
    // 行锁使同一验证码的并发提交串行化；提交错误次数后再在事务外报错。
    const rows = await tx.$queryRaw<{ id: number; code_hash: string | null; expires_at: Date | null; attempts: number; pending_token: string | null }[]>`
      SELECT "id", "code_hash", "expires_at", "attempts", "pending_token"
      FROM "EmailVerificationCode"
      WHERE "email" = ${input.email} AND "purpose" = ${PURPOSE}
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
    const user = await tx.user.create({
      data: {
        email: input.email, username: input.username, nickname: input.username,
        password: input.passwordHash, role: Role.Normal, status: Status.Enable,
      },
      select: { id: true, nickname: true, role: true },
    });
    await tx.emailVerificationCode.delete({ where: { id: record.id } });
    return { kind: 'created', user };
  });
}

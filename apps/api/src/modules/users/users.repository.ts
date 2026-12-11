import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { UserRegistrationCheckBody } from '@moelian/contracts/user';
import { AccountStatus } from '@moelian/db';
import type {
  DbClient,
  DbTransactionClient,
  Prisma,
  User,
  UserEmailVerification,
} from '@moelian/db';

const USER_PROFILE_SELECT = {
  id: true,
  username: true,
} satisfies Prisma.UserSelect;

export type UserProfileRow = Prisma.UserGetPayload<{
  select: typeof USER_PROFILE_SELECT;
}>;

const ACTIVE_SESSION_SELECT = {
  id: true,
  expires_at: true,
  user: { select: USER_PROFILE_SELECT },
} satisfies Prisma.UserSessionSelect;

type ActiveUserSessionRow = Prisma.UserSessionGetPayload<{
  select: typeof ACTIVE_SESSION_SELECT;
}>;

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  transaction<T>(fn: (tx: DbTransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn);
  }

  findConflicts(
    input: UserRegistrationCheckBody,
  ): Promise<Array<Pick<User, 'username' | 'email'>>> {
    const conditions: Array<Prisma.UserWhereInput> = [];
    if (input.username !== undefined) conditions.push({ username: input.username });
    if (input.email !== undefined) conditions.push({ email: input.email });

    return this.db.user.findMany({
      where: { OR: conditions },
      select: { username: true, email: true },
    });
  }

  findByIdentifier(identifier: string): Promise<User | null> {
    return this.db.user.findFirst({
      where: { OR: [{ username: identifier }, { email: identifier }] },
    });
  }

  createUserInTx(
    tx: DbTransactionClient,
    data: Pick<User, 'username' | 'email' | 'password_hash'>,
  ): Promise<UserProfileRow> {
    return tx.user.create({
      data,
      select: USER_PROFILE_SELECT,
    });
  }

  async reserveVerificationCode(input: {
    email: string;
    id: string;
    codeHash: string;
    now: Date;
    expiresAt: Date;
    cooldownCutoff: Date;
  }): Promise<boolean> {
    const reserved = await this.db.$queryRaw<Array<Pick<UserEmailVerification, 'id'>>>`
      INSERT INTO "UserEmailVerification" ("email", "id", "code_hash", "attempts", "sent_at", "expires_at")
      VALUES (${input.email}, ${input.id}::uuid, ${input.codeHash}, 0, ${input.now}, ${input.expiresAt})
      ON CONFLICT ("email") DO UPDATE
      SET "id" = EXCLUDED."id", "code_hash" = EXCLUDED."code_hash", "attempts" = 0,
          "sent_at" = EXCLUDED."sent_at", "expires_at" = EXCLUDED."expires_at"
      WHERE "UserEmailVerification"."sent_at" <= ${input.cooldownCutoff}
      RETURNING "id"
    `;
    return reserved.length > 0;
  }

  async releaseVerificationCode(email: string, id: string): Promise<void> {
    await this.db.userEmailVerification.deleteMany({ where: { email, id } });
  }

  async lockVerificationCodeInTx(
    tx: DbTransactionClient,
    email: string,
  ): Promise<UserEmailVerification | undefined> {
    const [record] = await tx.$queryRaw<Array<UserEmailVerification>>`
      SELECT * FROM "UserEmailVerification" WHERE "email" = ${email} FOR UPDATE
    `;
    return record;
  }

  async incrementVerificationAttemptsInTx(tx: DbTransactionClient, email: string): Promise<void> {
    await tx.userEmailVerification.update({
      where: { email },
      data: { attempts: { increment: 1 } },
    });
  }

  async deleteVerificationCodeInTx(tx: DbTransactionClient, email: string): Promise<void> {
    await tx.userEmailVerification.delete({ where: { email } });
  }

  async deleteExpiredCodes(now: Date): Promise<number> {
    const result = await this.db.userEmailVerification.deleteMany({
      where: { expires_at: { lt: now } },
    });
    return result.count;
  }

  async createSessionInTx(
    tx: DbTransactionClient,
    data: { id: string; userId: number; tokenHash: string; expiresAt: Date },
  ): Promise<void> {
    await tx.userSession.create({
      data: {
        id: data.id,
        user_id: data.userId,
        token_hash: data.tokenHash,
        expires_at: data.expiresAt,
      },
    });
  }

  findActiveSessionByTokenHash(tokenHash: string, now: Date): Promise<ActiveUserSessionRow | null> {
    return this.db.userSession.findFirst({
      where: {
        token_hash: tokenHash,
        revoked_at: null,
        expires_at: { gt: now },
        user: { status: AccountStatus.Active },
      },
      select: ACTIVE_SESSION_SELECT,
    });
  }

  async extendSessionExpiry(sessionId: string, expiresAt: Date): Promise<void> {
    await this.db.userSession.updateMany({
      where: { id: sessionId, revoked_at: null },
      data: { expires_at: expiresAt },
    });
  }

  async revokeSessionByTokenHash(
    tokenHash: string,
    now: Date,
    tx?: DbTransactionClient,
  ): Promise<void> {
    const client = tx ?? this.db;
    await client.userSession.updateMany({
      where: { token_hash: tokenHash, revoked_at: null },
      data: { revoked_at: now },
    });
  }

  async deleteExpiredSessions(cutoff: Date): Promise<number> {
    const result = await this.db.userSession.deleteMany({
      where: {
        OR: [
          { expires_at: { lt: cutoff } },
          {
            revoked_at: {
              not: null,
              lt: cutoff,
            },
          },
        ],
      },
    });
    return result.count;
  }
}

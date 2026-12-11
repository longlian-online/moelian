import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AccountStatus } from '@moelian/db';
import type { DbClient, DbTransactionClient, Prisma } from '@moelian/db';

const ACTIVE_USER_SESSION_SELECT = {
  id: true,
  expires_at: true,
  user: { select: { id: true, username: true } },
} satisfies Prisma.UserSessionSelect;

export type ActiveUserSessionRow = Prisma.UserSessionGetPayload<{
  select: typeof ACTIVE_USER_SESSION_SELECT;
}>;

@Injectable()
export class SessionsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  transaction<T>(fn: (tx: DbTransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn);
  }

  async createUserSessionInTx(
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

  findActiveUserSessionByTokenHash(
    tokenHash: string,
    now: Date,
  ): Promise<ActiveUserSessionRow | null> {
    return this.db.userSession.findFirst({
      where: {
        token_hash: tokenHash,
        revoked_at: null,
        expires_at: { gt: now },
        user: { status: AccountStatus.Active },
      },
      select: ACTIVE_USER_SESSION_SELECT,
    });
  }

  async extendUserSessionExpiry(sessionId: string, expiresAt: Date): Promise<void> {
    await this.db.userSession.updateMany({
      where: { id: sessionId, revoked_at: null },
      data: { expires_at: expiresAt },
    });
  }

  async revokeUserSessionByTokenHash(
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

  async deleteExpiredUserSessions(cutoff: Date): Promise<number> {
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

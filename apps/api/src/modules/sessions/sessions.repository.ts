import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { UserProfile } from '@moelian/contracts/user';
import { AccountStatus } from '@moelian/db';
import type { DbClient, DbTransactionClient, UserSession } from '@moelian/db';

type NewSession = Pick<UserSession, 'id' | 'user_id' | 'token_hash' | 'expires_at'>;
type RefreshedSession = UserProfile & { sessionId: UserSession['id'] };

@Injectable()
export class SessionsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  transaction<T>(work: (tx: DbTransactionClient) => Promise<T>) {
    return this.db.$transaction(work);
  }

  async createUserSession(
    data: NewSession,
    verifiedHash: string,
    previousHash?: string,
  ): Promise<void> {
    await this.db.$transaction(async (tx) => {
      // 与改密事务互斥，避免旧密码验证通过后跨过撤销操作创建会话。
      const [row] = await tx.$queryRaw<Array<{ id: number }>>`
        SELECT id FROM "User" WHERE id=${data.user_id} AND "password_hash"=${verifiedHash} AND status='Active' FOR SHARE
      `;
      if (!row) throw new AppError('INVALID_CREDENTIALS');
      if (previousHash) await this.revokeUserSessionByTokenHash(previousHash, new Date(), tx);
      await tx.userSession.create({ data, select: { id: true } });
    });
  }

  async findActiveProfile(sessionId: string, userId: number, now: Date) {
    const [user] = await this.db.$queryRaw<Array<UserProfile>>`
      SELECT u.id, u.username FROM "UserSession" s JOIN "User" u ON u.id = s.user_id
      WHERE s.id = ${sessionId}::uuid AND s.user_id = ${userId}
        AND s.revoked_at IS NULL AND s.expires_at > ${now}
        AND u.status = ${AccountStatus.Active}::"AccountStatus"
    `;
    return user;
  }

  async rotateUserSession(hash: string, nextHash: string, now: Date, expiresAt: Date) {
    // 在同一条语句内核对旧摘要、替换并取回资料，并发提交同一令牌只有一次能命中。
    const [session] = await this.db.$queryRaw<Array<RefreshedSession>>`
      UPDATE "UserSession" s SET token_hash = ${nextHash}, expires_at = ${expiresAt}
      FROM "User" u WHERE s.user_id = u.id AND s.token_hash = ${hash}
        AND s.revoked_at IS NULL AND s.expires_at > ${now}
        AND u.status = ${AccountStatus.Active}::"AccountStatus"
      RETURNING s.id AS "sessionId", u.id, u.username
    `;
    return session;
  }

  async revokeAllInTx(tx: DbTransactionClient, userId: number): Promise<void> {
    await tx.userSession.updateMany({
      where: { user_id: userId, revoked_at: null },
      data: { revoked_at: new Date() },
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

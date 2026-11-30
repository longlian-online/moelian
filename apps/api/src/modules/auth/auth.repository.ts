import { Inject, Injectable } from '@nestjs/common';

import type { DbClient, DbTransactionClient, RefreshSession } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

export interface CreateRefreshSessionInput {
  readonly id: string;
  readonly userId: number;
  readonly familyId: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly userAgent?: string;
  readonly ipAddress?: string;
}

@Injectable()
export class AuthRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async runTransaction<T>(fn: (tx: DbTransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn);
  }

  async createSession(
    data: CreateRefreshSessionInput,
    tx?: DbTransactionClient,
  ): Promise<RefreshSession> {
    const client = tx ?? this.db;
    return client.refreshSession.create({
      data: {
        id: data.id,
        user_id: data.userId,
        family_id: data.familyId,
        token_hash: data.tokenHash,
        expires_at: data.expiresAt,
        user_agent: data.userAgent ?? null,
        ip_address: data.ipAddress ?? null,
      },
    });
  }

  async findByTokenHash(
    tokenHash: string,
    tx?: DbTransactionClient,
  ): Promise<RefreshSession | null> {
    const client = tx ?? this.db;
    return client.refreshSession.findUnique({
      where: { token_hash: tokenHash },
    });
  }

  /**
   * 原子轮换刷新会话：
   * 仅当旧会话尚未被吊销时才将其标记为已轮换并写入新会话；
   * 返回 false 表示并发重放竞争，调用方须按 family_id 吊销整链。
   */
  async rotateSessionAtomic(
    oldSessionId: string,
    newSession: CreateRefreshSessionInput,
    now: Date,
  ): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      const updated = await tx.refreshSession.updateMany({
        where: { id: oldSessionId, revoked_at: null },
        data: { revoked_at: now, replaced_by_id: newSession.id },
      });
      if (updated.count === 0) {
        return false;
      }
      await this.createSession(newSession, tx);
      return true;
    });
  }

  async revokeById(id: string, now: Date, tx?: DbTransactionClient): Promise<void> {
    const client = tx ?? this.db;
    await client.refreshSession.updateMany({
      where: { id, revoked_at: null },
      data: { revoked_at: now },
    });
  }

  async revokeFamily(familyId: string, now: Date, tx?: DbTransactionClient): Promise<number> {
    const client = tx ?? this.db;
    const result = await client.refreshSession.updateMany({
      where: { family_id: familyId, revoked_at: null },
      data: { revoked_at: now },
    });
    return result.count;
  }

  async revokeAllForUser(
    userId: number,
    now: Date,
    exceptSessionId?: string,
    tx?: DbTransactionClient,
  ): Promise<number> {
    const client = tx ?? this.db;
    const result = await client.refreshSession.updateMany({
      where: {
        user_id: userId,
        revoked_at: null,
        ...(exceptSessionId !== undefined ? { id: { not: exceptSessionId } } : {}),
      },
      data: { revoked_at: now },
    });
    return result.count;
  }

  async deleteExpiredBefore(cutoff: Date): Promise<number> {
    const result = await this.db.refreshSession.deleteMany({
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

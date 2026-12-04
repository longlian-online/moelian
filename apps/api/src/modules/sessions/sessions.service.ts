import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { DAY_MS } from '@moelian/contracts/common';
import type { DbClient, DbTransactionClient, RefreshSession } from '@moelian/db';
import { notFilter } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

const REFRESH_RETENTION_MS = 7 * DAY_MS;

export type RefreshSessionClientMeta = Readonly<
  Partial<Pick<RefreshSession, 'user_agent' | 'ip_address'>>
>;

export type CreateRefreshSessionInput = Readonly<
  Pick<RefreshSession, 'user_id' | 'token_hash' | 'expires_at'> &
    Partial<Pick<RefreshSession, 'family_id'>>
> &
  RefreshSessionClientMeta;

export type RotateRefreshSessionInput = Readonly<
  Pick<RefreshSession, 'user_id' | 'family_id' | 'token_hash' | 'expires_at'>
> &
  RefreshSessionClientMeta & {
    readonly currentSessionId: RefreshSession['id'];
    readonly now: Date;
  };

@Injectable()
export class SessionsService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async create(input: CreateRefreshSessionInput): Promise<RefreshSession> {
    return this.db.refreshSession.create({
      data: {
        id: randomUUID(),
        user_id: input.user_id,
        family_id: input.family_id ?? randomUUID(),
        token_hash: input.token_hash,
        expires_at: input.expires_at,
        user_agent: input.user_agent ?? null,
        ip_address: input.ip_address ?? null,
      },
    });
  }

  async findByTokenHash(tokenHash: string): Promise<RefreshSession | null> {
    return this.db.refreshSession.findUnique({
      where: { token_hash: tokenHash },
    });
  }

  /** 仅当旧会话未吊销时原子标记已轮换并写入新会话；未命中返回 false 表示发生并发重放竞争。 */
  async rotate(input: RotateRefreshSessionInput): Promise<boolean> {
    const nextSessionId = randomUUID();
    return this.db.$transaction(async (tx: DbTransactionClient) => {
      const updated = await tx.refreshSession.updateMany({
        where: { id: input.currentSessionId, revoked_at: null },
        data: { revoked_at: input.now, replaced_by_id: nextSessionId },
      });
      if (updated.count === 0) {
        return false;
      }
      await tx.refreshSession.create({
        data: {
          id: nextSessionId,
          user_id: input.user_id,
          family_id: input.family_id,
          token_hash: input.token_hash,
          expires_at: input.expires_at,
          user_agent: input.user_agent ?? null,
          ip_address: input.ip_address ?? null,
        },
      });
      return true;
    });
  }

  async revokeById(id: string, now: Date): Promise<void> {
    await this.db.refreshSession.updateMany({
      where: { id, revoked_at: null },
      data: { revoked_at: now },
    });
  }

  async revokeFamily(familyId: string, now: Date): Promise<void> {
    await this.db.refreshSession.updateMany({
      where: { family_id: familyId, revoked_at: null },
      data: { revoked_at: now },
    });
  }

  async revokeAllForUserInTx(
    client: DbClient | DbTransactionClient,
    userId: number,
    now: Date,
    exceptSessionId?: string,
  ): Promise<number> {
    const result = await client.refreshSession.updateMany({
      where: {
        user_id: userId,
        revoked_at: null,
        id: notFilter(exceptSessionId),
      },
      data: { revoked_at: now },
    });
    return result.count;
  }

  async cleanExpired(): Promise<number> {
    const cutoff = new Date(Date.now() - REFRESH_RETENTION_MS);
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

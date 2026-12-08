import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { DAY_MS } from '@moelian/contracts/common';
import type { AdminRefreshSession, DbClient, DbTransactionClient } from '@moelian/db';
import { notFilter } from '@moelian/db';

const REFRESH_RETENTION_MS = 7 * DAY_MS;

export type RefreshSessionClientMeta = Readonly<
  Partial<Pick<AdminRefreshSession, 'user_agent' | 'ip_address'>>
>;

export type CreateRefreshSessionInput = Readonly<
  Pick<AdminRefreshSession, 'admin_id' | 'token_hash' | 'expires_at'> &
    Partial<Pick<AdminRefreshSession, 'family_id'>>
> &
  RefreshSessionClientMeta;

export type RotateRefreshSessionInput = Readonly<
  Pick<AdminRefreshSession, 'admin_id' | 'family_id' | 'token_hash' | 'expires_at'>
> &
  RefreshSessionClientMeta & {
    readonly currentSessionId: AdminRefreshSession['id'];
    readonly now: Date;
  };

@Injectable()
export class SessionsService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async create(input: CreateRefreshSessionInput): Promise<AdminRefreshSession> {
    return this.db.adminRefreshSession.create({
      data: {
        id: randomUUID(),
        admin_id: input.admin_id,
        family_id: input.family_id ?? randomUUID(),
        token_hash: input.token_hash,
        expires_at: input.expires_at,
        user_agent: input.user_agent ?? null,
        ip_address: input.ip_address ?? null,
      },
    });
  }

  async findByTokenHash(tokenHash: string): Promise<AdminRefreshSession | null> {
    return this.db.adminRefreshSession.findUnique({
      where: { token_hash: tokenHash },
    });
  }

  /** 仅当旧会话未吊销时原子标记已轮换并写入新会话；未命中返回 false 表示发生并发重放竞争。 */
  async rotate(input: RotateRefreshSessionInput): Promise<boolean> {
    const nextSessionId = randomUUID();
    return this.db.$transaction(async (tx: DbTransactionClient) => {
      const updated = await tx.adminRefreshSession.updateMany({
        where: { id: input.currentSessionId, revoked_at: null },
        data: { revoked_at: input.now, replaced_by_id: nextSessionId },
      });
      if (updated.count === 0) {
        return false;
      }
      await tx.adminRefreshSession.create({
        data: {
          id: nextSessionId,
          admin_id: input.admin_id,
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
    await this.db.adminRefreshSession.updateMany({
      where: { id, revoked_at: null },
      data: { revoked_at: now },
    });
  }

  async revokeFamily(familyId: string, now: Date): Promise<void> {
    await this.db.adminRefreshSession.updateMany({
      where: { family_id: familyId, revoked_at: null },
      data: { revoked_at: now },
    });
  }

  async revokeAllForAdminInTx(
    client: DbClient | DbTransactionClient,
    adminId: number,
    now: Date,
    exceptSessionId?: string,
  ): Promise<number> {
    const result = await client.adminRefreshSession.updateMany({
      where: {
        admin_id: adminId,
        revoked_at: null,
        id: notFilter(exceptSessionId),
      },
      data: { revoked_at: now },
    });
    return result.count;
  }

  async cleanExpired(): Promise<number> {
    const cutoff = new Date(Date.now() - REFRESH_RETENTION_MS);
    const result = await this.db.adminRefreshSession.deleteMany({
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

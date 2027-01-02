import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { DAY_MS } from '@moelian/contracts/common';
import type {
  DbClient,
  DbQueryable,
  DbTransactionClient,
  Models,
  Scalars,
  Shape,
} from '@moelian/db';
import { and, or } from '@moelian/db';

const REFRESH_RETENTION_MS = 7 * DAY_MS;

export type RefreshSessionClientMeta = Partial<
  Shape<Models.public_AdminRefreshSession, { '+': 'user_agent' | 'ip_address' }>
>;

export type CreateRefreshSessionInput = Shape<
  Models.public_AdminRefreshSession,
  { '+': 'admin_id' | 'token_hash' | 'expires_at' }
> &
  Partial<Shape<Models.public_AdminRefreshSession, { '+': 'family_id' }>> &
  RefreshSessionClientMeta;

export type RotateRefreshSessionInput = Shape<
  Models.public_AdminRefreshSession,
  { '+': 'admin_id' | 'family_id' | 'token_hash' | 'expires_at' }
> &
  RefreshSessionClientMeta & {
    currentSessionId: Models.public_AdminRefreshSession['id'];
    now: Date;
  };

@Injectable()
export class SessionsService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async create(
    input: CreateRefreshSessionInput,
  ): Promise<Scalars<Models.public_AdminRefreshSession>> {
    return this.db.orm.public.AdminRefreshSession.create({
      id: randomUUID(),
      admin_id: input.admin_id,
      family_id: input.family_id ?? randomUUID(),
      token_hash: input.token_hash,
      expires_at: input.expires_at,
      user_agent: input.user_agent ?? null,
      ip_address: input.ip_address ?? null,
    });
  }

  async findByTokenHash(
    tokenHash: string,
  ): Promise<Scalars<Models.public_AdminRefreshSession> | null> {
    return this.db.orm.public.AdminRefreshSession.where({ token_hash: tokenHash }).first();
  }

  /** 仅当旧会话未吊销时原子标记已轮换并写入新会话；未命中返回 false 表示发生并发重放竞争。 */
  async rotate(input: RotateRefreshSessionInput): Promise<boolean> {
    const nextSessionId = randomUUID();
    return this.db.transaction(async (tx: DbTransactionClient) => {
      const updatedCount = await tx.orm.public.AdminRefreshSession.where({
        id: input.currentSessionId,
        revoked_at: null,
      }).updateAndCount({ revoked_at: input.now, replaced_by_id: nextSessionId });
      if (updatedCount === 0) {
        return false;
      }
      await tx.orm.public.AdminRefreshSession.create({
        id: nextSessionId,
        admin_id: input.admin_id,
        family_id: input.family_id,
        token_hash: input.token_hash,
        expires_at: input.expires_at,
        user_agent: input.user_agent ?? null,
        ip_address: input.ip_address ?? null,
      });
      return true;
    });
  }

  async revokeById(id: string, now: Date): Promise<void> {
    await this.db.orm.public.AdminRefreshSession.where({ id, revoked_at: null }).updateAndCount({
      revoked_at: now,
    });
  }

  async revokeFamily(familyId: string, now: Date): Promise<void> {
    await this.db.orm.public.AdminRefreshSession.where({
      family_id: familyId,
      revoked_at: null,
    }).updateAndCount({ revoked_at: now });
  }

  async revokeAllForAdminInTx(
    client: DbQueryable,
    adminId: number,
    now: Date,
    exceptSessionId?: string,
  ): Promise<number> {
    return client.orm.public.AdminRefreshSession.where({
      admin_id: adminId,
      revoked_at: null,
    })
      .with((q) =>
        exceptSessionId !== undefined ? q.where((s) => s.id.neq(exceptSessionId)) : undefined,
      )
      .updateAndCount({ revoked_at: now });
  }

  async cleanExpired(runAt: Date): Promise<number> {
    const cutoff = new Date(runAt.getTime() - REFRESH_RETENTION_MS);
    return this.db.orm.public.AdminRefreshSession.where((s) =>
      or(s.expires_at.lt(cutoff), and(s.revoked_at.isNotNull(), s.revoked_at.lt(cutoff))),
    ).deleteAndCount();
  }
}

import { Injectable } from '@nestjs/common';

import type { DbClient, DbTransactionClient } from '@moelian/db';

/**
 * 统一的刷新会话吊销执行器，供 AuthModule 与 UsersModule 在同一事务中复用，
 * 既保证用户禁用/改密/重置/删号与会话吊销原子提交，又避免 AuthModule 与 UsersModule 循环依赖。
 */
@Injectable()
export class RefreshSessionRevoker {
  async revokeAllForUser(
    client: DbClient | DbTransactionClient,
    userId: number,
    now: Date,
    exceptSessionId?: string,
  ): Promise<number> {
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
}

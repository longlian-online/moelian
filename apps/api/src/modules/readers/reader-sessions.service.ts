import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { ReaderProfile } from '@moelian/contracts/reader';
import { AccountStatus } from '@moelian/db';
import type { DbClient, DbTransactionClient } from '@moelian/db';

import {
  USER_PROFILE_SELECT,
  USER_SESSION_RETENTION_MS,
  USER_SESSION_TTL_MS,
} from './readers.constants.ts';

const TOKEN_PATTERN = /^[\w-]{43}$/;

const isValidToken = (token: string | undefined): token is string =>
  token !== undefined && TOKEN_PATTERN.test(token);

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

@Injectable()
export class ReaderSessionsService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async createInTx(
    tx: DbTransactionClient,
    userId: number,
    previousToken?: string,
  ): Promise<string> {
    await this.revoke(tx, previousToken);
    const token = randomBytes(32).toString('base64url');
    await tx.userSession.create({
      data: {
        id: randomUUID(),
        user_id: userId,
        token_hash: hashToken(token),
        expires_at: new Date(Date.now() + USER_SESSION_TTL_MS),
      },
    });
    return token;
  }

  async findActiveUser(token: string | undefined): Promise<ReaderProfile> {
    if (!isValidToken(token)) {
      throw new AppError('UNAUTHORIZED');
    }
    const session = await this.db.userSession.findFirst({
      where: {
        token_hash: hashToken(token),
        revoked_at: null,
        expires_at: { gt: new Date() },
        user: { status: AccountStatus.Active },
      },
      select: { user: { select: USER_PROFILE_SELECT } },
    });
    if (!session) {
      throw new AppError('UNAUTHORIZED');
    }
    return session.user;
  }

  async revokeByToken(token: string | undefined): Promise<void> {
    await this.revoke(this.db, token);
  }

  async cleanExpired(): Promise<number> {
    const cutoff = new Date(Date.now() - USER_SESSION_RETENTION_MS);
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

  private async revoke(
    client: DbClient | DbTransactionClient,
    token: string | undefined,
  ): Promise<void> {
    if (!isValidToken(token)) {
      return;
    }
    await client.userSession.updateMany({
      where: { token_hash: hashToken(token), revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }
}

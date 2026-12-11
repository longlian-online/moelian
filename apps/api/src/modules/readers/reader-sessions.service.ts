import { randomBytes, randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { DbClient, DbTransactionClient } from '@moelian/db';

import { hashReaderToken, isReaderToken } from './reader-session-token.helper.ts';
import { READER_SESSION_TTL_MS } from './readers.constants.ts';

@Injectable()
export class ReaderSessionsService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async createInTx(tx: DbTransactionClient, readerId: number, previousToken?: string) {
    await this.revoke(tx, previousToken);
    const token = randomBytes(32).toString('base64url');
    await tx.readerSession.create({
      data: {
        id: randomUUID(),
        reader_id: readerId,
        token_hash: hashReaderToken(token),
        expires_at: new Date(Date.now() + READER_SESSION_TTL_MS),
      },
    });
    return token;
  }

  logout(token: string | undefined): Promise<void> {
    return this.revoke(this.db, token);
  }

  private async revoke(db: DbTransactionClient, token: string | undefined): Promise<void> {
    if (!isReaderToken(token)) return;
    await db.readerSession.updateMany({
      where: { token_hash: hashReaderToken(token), revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }
}

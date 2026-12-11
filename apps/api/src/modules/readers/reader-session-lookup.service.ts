import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { ReaderProfile } from '@moelian/contracts/reader';
import { AccountStatus } from '@moelian/db';
import type { DbClient } from '@moelian/db';

import { hashReaderToken, isReaderToken } from './reader-session-token.helper.ts';
import { READER_PROFILE_SELECT } from './readers.constants.ts';

@Injectable()
export class ReaderSessionLookupService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async me(token: string | undefined): Promise<ReaderProfile> {
    if (!isReaderToken(token)) throw new AppError('UNAUTHORIZED');
    const session = await this.db.readerSession.findFirst({
      where: {
        token_hash: hashReaderToken(token),
        revoked_at: null,
        expires_at: { gt: new Date() },
        reader: { status: AccountStatus.Active },
      },
      select: { reader: { select: READER_PROFILE_SELECT } },
    });
    if (!session) throw new AppError('UNAUTHORIZED');
    return session.reader;
  }
}

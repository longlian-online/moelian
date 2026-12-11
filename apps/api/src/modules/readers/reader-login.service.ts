import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { ReaderLoginBody } from '@moelian/contracts/reader';
import { AccountStatus } from '@moelian/db';
import type { DbClient } from '@moelian/db';

import { hashReaderPassword, verifyReaderPassword } from './password.helper.ts';
import { ReaderSessionsService } from './reader-sessions.service.ts';

@Injectable()
export class ReaderLoginService {
  private readonly dummyPassword = hashReaderPassword(randomBytes(32).toString('base64url'));

  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly sessions: ReaderSessionsService,
  ) {}

  async login(input: ReaderLoginBody, previousToken?: string) {
    const reader = await this.db.reader.findFirst({
      where: { OR: [{ username: input.identifier }, { email: input.identifier }] },
    });
    const matches = await verifyReaderPassword(
      input.password,
      reader?.password_hash ?? (await this.dummyPassword),
    );
    if (!reader || !matches || reader.status !== AccountStatus.Active) {
      throw new AppError('INVALID_CREDENTIALS');
    }
    const token = await this.db.$transaction((tx) =>
      this.sessions.createInTx(tx, reader.id, previousToken),
    );
    return { reader: { id: reader.id, username: reader.username }, token };
  }
}

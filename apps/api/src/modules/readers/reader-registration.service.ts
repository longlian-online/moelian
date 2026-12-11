import { Injectable } from '@nestjs/common';

import type { ReaderRegisterBody } from '@moelian/contracts/reader';

import { hashReaderPassword } from './password.helper.ts';
import { ReaderCodeTransactionService } from './reader-code-transaction.service.ts';
import { ReaderRegistrationFieldsService } from './reader-registration-fields.service.ts';
import { ReaderSessionsService } from './reader-sessions.service.ts';
import { READER_PROFILE_SELECT } from './readers.constants.ts';

@Injectable()
export class ReaderRegistrationService {
  constructor(
    private readonly codes: ReaderCodeTransactionService,
    private readonly sessions: ReaderSessionsService,
    private readonly fields: ReaderRegistrationFieldsService,
  ) {}

  async register(input: ReaderRegisterBody, previousToken?: string) {
    const passwordHash = await hashReaderPassword(input.password);
    return this.codes
      .run(input.email, input.code, async (tx) => {
        const reader = await tx.reader.create({
          data: { username: input.username, email: input.email, password_hash: passwordHash },
          select: READER_PROFILE_SELECT,
        });
        return { reader, token: await this.sessions.createInTx(tx, reader.id, previousToken) };
      })
      .catch((error: unknown) => this.fields.rethrowRegistrationError(input, error));
  }
}

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import type { DbTransactionClient, ReaderEmailVerification } from '@moelian/db';

import { digestReaderCode, readerCodeMatches } from './reader-code.helper.ts';
import { READER_CODE_MAX_ATTEMPTS } from './readers.constants.ts';

@Injectable()
export class ReaderCodeConsumptionService {
  constructor(private readonly config: AppConfigService) {}

  async consumeInTx(tx: DbTransactionClient, email: string, code: string): Promise<boolean> {
    const [record] = await tx.$queryRaw<Array<ReaderEmailVerification>>`
      SELECT * FROM "ReaderEmailVerification" WHERE "email" = ${email} FOR UPDATE
    `;
    if (!record || record.expires_at <= new Date() || record.attempts >= READER_CODE_MAX_ATTEMPTS) {
      return false;
    }
    const digest = digestReaderCode(this.config.auth.jwtSecret, email, record.id, code);
    if (!readerCodeMatches(record.code_hash, digest)) {
      await tx.readerEmailVerification.update({
        where: { email },
        data: { attempts: { increment: 1 } },
      });
      return false;
    }
    await tx.readerEmailVerification.delete({ where: { email } });
    return true;
  }
}

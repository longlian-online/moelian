import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { DbClient, DbTransactionClient } from '@moelian/db';

import { ReaderCodeConsumptionService } from './reader-code-consumption.service.ts';
import { ReaderCodeRedisSettlementService } from './reader-code-redis-settlement.service.ts';
import { ReaderCodeRedisVerificationService } from './reader-code-redis-verification.service.ts';

@Injectable()
export class ReaderCodeTransactionService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly postgres: ReaderCodeConsumptionService,
    private readonly redis: ReaderCodeRedisVerificationService,
    private readonly settlement: ReaderCodeRedisSettlementService,
  ) {}

  async run<T>(
    email: string,
    code: string,
    create: (tx: DbTransactionClient) => Promise<T>,
  ): Promise<T> {
    const claim = this.redis.enabled ? await this.redis.claim(email, code) : undefined;
    if (claim === null) throw new AppError('READER_CODE_INVALID');
    let committed = false;
    try {
      const result = await this.db.$transaction(async (tx) => {
        if (claim === undefined && !(await this.postgres.consumeInTx(tx, email, code))) return null;
        return { value: await create(tx) };
      });
      if (result === null) throw new AppError('READER_CODE_INVALID');
      committed = true;
      return result.value;
    } finally {
      if (claim) await this.settlement.finish(claim, committed);
    }
  }
}

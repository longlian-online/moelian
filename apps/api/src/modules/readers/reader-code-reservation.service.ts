import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { DbClient, ReaderEmailVerification } from '@moelian/db';

import { ReaderCodeRedisReservationService } from './reader-code-redis-reservation.service.ts';
import { READER_CODE_COOLDOWN_SECONDS, READER_CODE_TTL_MS } from './readers.constants.ts';

@Injectable()
export class ReaderCodeReservationService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly redis: ReaderCodeRedisReservationService,
  ) {}

  async reserve(email: string, id: string, digest: string): Promise<void> {
    if (this.redis.enabled) return this.redis.reserve(email, id, digest);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + READER_CODE_TTL_MS);
    const cutoff = new Date(now.getTime() - READER_CODE_COOLDOWN_SECONDS * 1000);
    const reserved = await this.db.$queryRaw<Array<Pick<ReaderEmailVerification, 'id'>>>`
      INSERT INTO "ReaderEmailVerification" ("email", "id", "code_hash", "attempts", "sent_at", "expires_at")
      VALUES (${email}, ${id}::uuid, ${digest}, 0, ${now}, ${expiresAt})
      ON CONFLICT ("email") DO UPDATE
      SET "id" = EXCLUDED."id", "code_hash" = EXCLUDED."code_hash", "attempts" = 0,
          "sent_at" = EXCLUDED."sent_at", "expires_at" = EXCLUDED."expires_at"
      WHERE "ReaderEmailVerification"."sent_at" <= ${cutoff}
      RETURNING "id"
    `;
    if (reserved.length === 0) {
      throw new AppError('TOO_MANY_REQUESTS', '请等待 60 秒后再获取验证码');
    }
  }

  async release(email: string, id: string): Promise<void> {
    if (this.redis.enabled) return this.redis.release(email, id);
    await this.db.readerEmailVerification.deleteMany({ where: { email, id } });
  }
}

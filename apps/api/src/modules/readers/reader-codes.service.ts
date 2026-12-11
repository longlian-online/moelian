import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { MailService } from '#infra/mail/mail.service.ts';
import type { ReaderCodeResponse } from '@moelian/contracts/reader';
import type { DbClient, DbTransactionClient, UserEmailVerification } from '@moelian/db';

import {
  USER_CODE_COOLDOWN_SECONDS,
  USER_CODE_MAX_ATTEMPTS,
  USER_CODE_TTL_MS,
} from './readers.constants.ts';

const digestCode = (secret: string, email: string, id: string, code: string): string =>
  createHmac('sha256', secret)
    .update(JSON.stringify(['reader-register', email, id, code]))
    .digest('hex');

const codeMatches = (expected: string, received: string): boolean => {
  const expectedBytes = Buffer.from(expected, 'hex');
  const receivedBytes = Buffer.from(received, 'hex');
  return (
    expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes)
  );
};

@Injectable()
export class ReaderCodesService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly config: AppConfigService,
    private readonly mail: MailService,
  ) {}

  async send(email: string): Promise<ReaderCodeResponse> {
    const id = randomUUID();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const digest = digestCode(this.config.auth.jwtSecret, email, id, code);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + USER_CODE_TTL_MS);
    const cutoff = new Date(now.getTime() - USER_CODE_COOLDOWN_SECONDS * 1000);

    const reserved = await this.db.$queryRaw<Array<Pick<UserEmailVerification, 'id'>>>`
      INSERT INTO "UserEmailVerification" ("email", "id", "code_hash", "attempts", "sent_at", "expires_at")
      VALUES (${email}, ${id}::uuid, ${digest}, 0, ${now}, ${expiresAt})
      ON CONFLICT ("email") DO UPDATE
      SET "id" = EXCLUDED."id", "code_hash" = EXCLUDED."code_hash", "attempts" = 0,
          "sent_at" = EXCLUDED."sent_at", "expires_at" = EXCLUDED."expires_at"
      WHERE "UserEmailVerification"."sent_at" <= ${cutoff}
      RETURNING "id"
    `;
    if (reserved.length === 0) {
      throw new AppError('TOO_MANY_REQUESTS', '请等待 60 秒后再获取验证码');
    }

    try {
      const delivery = await this.mail.send({
        to: email,
        subject: 'moelian 注册验证码',
        text: `你的 moelian 注册验证码是 ${code}，10 分钟内有效。请勿将验证码告诉他人。如果不是你发起的注册，请忽略此邮件。`,
      });
      return { delivery, resendAfterSeconds: USER_CODE_COOLDOWN_SECONDS };
    } catch (error: unknown) {
      await this.db.userEmailVerification.deleteMany({ where: { email, id } });
      throw error;
    }
  }

  async consumeInTx(tx: DbTransactionClient, email: string, code: string): Promise<boolean> {
    const [record] = await tx.$queryRaw<Array<UserEmailVerification>>`
      SELECT * FROM "UserEmailVerification" WHERE "email" = ${email} FOR UPDATE
    `;
    if (!record || record.expires_at <= new Date() || record.attempts >= USER_CODE_MAX_ATTEMPTS) {
      return false;
    }

    const digest = digestCode(this.config.auth.jwtSecret, email, record.id, code);
    if (!codeMatches(record.code_hash, digest)) {
      await tx.userEmailVerification.update({
        where: { email },
        data: { attempts: { increment: 1 } },
      });
      return false;
    }

    await tx.userEmailVerification.delete({ where: { email } });
    return true;
  }

  async cleanExpired(): Promise<number> {
    const result = await this.db.userEmailVerification.deleteMany({
      where: { expires_at: { lt: new Date() } },
    });
    return result.count;
  }
}

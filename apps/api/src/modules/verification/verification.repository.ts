import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type {
  DbClient,
  DbTransactionClient,
  UserEmailVerification,
  VerificationPurpose,
} from '@moelian/db';

@Injectable()
export class VerificationRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async invalidateResetInTx(tx: DbTransactionClient, email: string) {
    await tx.userEmailVerification.deleteMany({ where: { email, purpose: 'RESET_PASSWORD' } });
  }

  private async lockResetRecipient(tx: DbTransactionClient, email: string) {
    const [row] = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT id FROM "User" WHERE email = ${email} AND status = 'Active' FOR SHARE
    `;
    return row;
  }

  async reserveVerificationCode(input: {
    purpose: VerificationPurpose;
    email: string;
    id: string;
    codeHash: string;
    now: Date;
    expiresAt: Date;
    cooldownCutoff: Date;
  }) {
    return this.db.$transaction(async (tx) => {
      const skip =
        input.purpose === 'RESET_PASSWORD' && !(await this.lockResetRecipient(tx, input.email));
      const status = skip ? 'SKIPPED' : 'PENDING';
      const reserved = await tx.$queryRaw<Array<Pick<UserEmailVerification, 'id'>>>`
        INSERT INTO "UserEmailVerification" (
          "purpose", "send_status", "email", "id", "code_hash", "attempts", "requested_at", "expires_at"
        ) VALUES (
          ${input.purpose}::"VerificationPurpose", ${status}::"VerificationSendStatus",
          ${input.email}, ${input.id}::uuid, ${input.codeHash}, 0, ${input.now}, ${input.expiresAt}
        )
        ON CONFLICT ("email", "purpose") DO UPDATE
        SET "id" = EXCLUDED."id", "code_hash" = EXCLUDED."code_hash", "attempts" = 0,
            "requested_at" = EXCLUDED."requested_at", "expires_at" = EXCLUDED."expires_at",
            "send_status" = EXCLUDED."send_status", "delivery" = NULL, "sent_at" = NULL
        WHERE "UserEmailVerification"."send_status" = 'FAILED'
           OR "UserEmailVerification"."requested_at" <= ${input.cooldownCutoff}
        RETURNING "id"
      `;
      return reserved.length ? status : null;
    });
  }

  async finishVerification(id: string, delivery?: 'file' | 'smtp'): Promise<void> {
    await this.db.userEmailVerification.updateMany({
      where: { id, send_status: 'PENDING' },
      data: delivery
        ? { send_status: 'SENT', sent_at: new Date(), delivery }
        : { send_status: 'FAILED' },
    });
  }

  verificationStatus(id: string) {
    return this.db.userEmailVerification.findUnique({
      where: { id },
      select: {
        purpose: true,
        send_status: true,
        delivery: true,
        requested_at: true,
        expires_at: true,
      },
    });
  }

  async lockVerificationCodeInTx(
    tx: DbTransactionClient,
    email: string,
    purpose: VerificationPurpose,
  ): Promise<UserEmailVerification | undefined> {
    const [record] = await tx.$queryRaw<Array<UserEmailVerification>>`
      SELECT * FROM "UserEmailVerification"
      WHERE "email" = ${email} AND "purpose" = ${purpose}::"VerificationPurpose"
      FOR UPDATE
    `;
    return record;
  }

  async incrementVerificationAttemptsInTx(tx: DbTransactionClient, id: string): Promise<void> {
    await tx.userEmailVerification.update({
      where: { id },
      data: { attempts: { increment: 1 } },
    });
  }

  async deleteVerificationCodeInTx(tx: DbTransactionClient, id: string): Promise<void> {
    await tx.userEmailVerification.delete({ where: { id } });
  }

  async deleteExpiredCodes(now: Date): Promise<number> {
    const result = await this.db.userEmailVerification.deleteMany({
      where: { expires_at: { lt: now } },
    });
    return result.count;
  }
}

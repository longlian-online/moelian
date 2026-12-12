import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { UserCodeBody, UserCodeResponse, UserCodeStatus } from '@moelian/contracts/user';
import type { DbTransactionClient } from '@moelian/db';

import { VerificationSenderService } from './verification-sender.service.ts';
import {
  USER_CODE_COOLDOWN_SECONDS,
  USER_CODE_MAX_ATTEMPTS,
  USER_CODE_TTL_MS,
} from './verification.constants.ts';
import { VerificationRepository } from './verification.repository.ts';

const digestCode = (
  secret: string,
  email: string,
  id: string,
  code: string,
  purpose: UserCodeBody['purpose'],
): string =>
  createHmac('sha256', secret)
    .update(
      JSON.stringify([
        purpose === 'REGISTER' ? 'user-register' : 'user-reset-password',
        email,
        id,
        code,
      ]),
    )
    .digest('hex');

const codeMatches = (expected: string, received: string): boolean => {
  const expectedBytes = Buffer.from(expected, 'hex');
  const receivedBytes = Buffer.from(received, 'hex');
  return (
    expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes)
  );
};

@Injectable()
export class VerificationService {
  constructor(
    private readonly repository: VerificationRepository,
    private readonly sender: VerificationSenderService,
    private readonly config: AppConfigService,
  ) {}

  async sendCode(email: string, purpose: UserCodeBody['purpose']): Promise<UserCodeResponse> {
    const id = randomUUID();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const now = new Date();
    const reserved = await this.repository.reserveVerificationCode({
      purpose,
      email,
      id,
      codeHash: digestCode(this.config.auth.jwtSecret, email, id, code, purpose),
      now,
      expiresAt: new Date(now.getTime() + USER_CODE_TTL_MS),
      cooldownCutoff: new Date(now.getTime() - USER_CODE_COOLDOWN_SECONDS * 1000),
    });
    if (!reserved) {
      throw new AppError('TOO_MANY_REQUESTS', '请等待 60 秒后再获取验证码');
    }

    if (reserved === 'PENDING' && !this.sender.start(id, email, code, purpose)) {
      await this.repository.finishVerification(id);
      throw new AppError('TOO_MANY_REQUESTS', '邮件服务繁忙，请稍后重试');
    }
    return { requestId: id, status: 'PENDING', resendAfterSeconds: USER_CODE_COOLDOWN_SECONDS };
  }

  async codeStatus(id: string): Promise<UserCodeStatus> {
    let row = await this.repository.verificationStatus(id);
    if (row?.send_status === 'PENDING') {
      if (Date.now() - row.requested_at.getTime() < USER_CODE_COOLDOWN_SECONDS * 1000) {
        return { status: 'PENDING' };
      }
      await this.repository.finishVerification(id);
      row = await this.repository.verificationStatus(id);
    }
    if (!row || row.expires_at.getTime() <= Date.now()) return { status: 'FAILED' };
    if (
      row.purpose === 'RESET_PASSWORD' &&
      (row.send_status === 'SENT' || row.send_status === 'SKIPPED')
    ) {
      return { status: 'PROCESSED' };
    }
    if (row.send_status === 'SENT' && (row.delivery === 'file' || row.delivery === 'smtp')) {
      return { status: 'SENT', delivery: row.delivery };
    }
    return { status: 'FAILED' };
  }

  invalidateResetInTx(tx: DbTransactionClient, email: string) {
    return this.repository.invalidateResetInTx(tx, email);
  }

  cleanExpiredCodes(): Promise<number> {
    return this.repository.deleteExpiredCodes(new Date());
  }

  async consumeCodeInTx(
    tx: DbTransactionClient,
    email: string,
    code: string,
    purpose: UserCodeBody['purpose'],
  ): Promise<boolean> {
    const record = await this.repository.lockVerificationCodeInTx(tx, email, purpose);
    if (
      record?.send_status !== 'SENT' ||
      record.expires_at <= new Date() ||
      record.attempts >= USER_CODE_MAX_ATTEMPTS
    ) {
      return false;
    }

    const digest = digestCode(this.config.auth.jwtSecret, email, record.id, code, purpose);
    if (!codeMatches(record.code_hash, digest)) {
      await this.repository.incrementVerificationAttemptsInTx(tx, record.id);
      return false;
    }

    await this.repository.deleteVerificationCodeInTx(tx, record.id);
    return true;
  }
}

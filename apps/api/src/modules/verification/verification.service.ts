import { createHmac, randomInt } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { MailService } from '#infra/mail/mail.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';

import { VERIFICATION_MAIL_ATTACHMENTS } from './verification-mail-assets.helper.ts';
import { renderUserCodeMailHtml } from './verification-mail-template.helper.ts';
import { VerificationStoreService } from './verification-store.service.ts';
import {
  VERIFICATION_CODE_LENGTH,
  VERIFICATION_CODE_TTL_SECONDS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
} from './verification.constants.ts';
import type { VerificationPurpose } from './verification.constants.ts';

export type { VerificationPurpose };

const CODE_UPPER_BOUND = 10 ** VERIFICATION_CODE_LENGTH;
const CODE_VALIDITY_LABEL = '10 分钟';

export interface SendVerificationCodeInput {
  email: string;
  purpose: VerificationPurpose;
  shouldDeliver: boolean;
}

@Injectable()
export class VerificationService {
  constructor(
    private readonly store: VerificationStoreService,
    private readonly mail: MailService,
    private readonly config: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  async sendCode(input: SendVerificationCodeInput): Promise<{ resendAfterSeconds: number }> {
    const email = input.email.trim().toLowerCase();
    const nowMs = Date.now();
    const slot = await this.store.acquireSendSlot(input.purpose, email, input.shouldDeliver, nowMs);
    if (!slot.allowed) {
      if (slot.reason === 'daily_limit') {
        throw new AppError('USER_MAIL_DAILY_LIMIT');
      }
      throw new AppError('TOO_MANY_REQUESTS', undefined, {
        data: { retryAfterSeconds: slot.retryAfterSeconds },
      });
    }

    if (!input.shouldDeliver) {
      return { resendAfterSeconds: VERIFICATION_RESEND_COOLDOWN_SECONDS };
    }

    const code = this.generateCode();
    const codeHash = this.hashCode(input.purpose, email, code);
    const title = input.purpose === 'register' ? '注册验证码' : '重置密码验证码';
    const subject = `【moelian】${title}`;
    const text = `【moelian】${title}：${code}（${CODE_VALIDITY_LABEL}内有效）。非本人操作请忽略。`;
    const html = renderUserCodeMailHtml(code, CODE_VALIDITY_LABEL, title);

    try {
      await this.mail.send({
        to: email,
        subject,
        text,
        html,
        attachments: VERIFICATION_MAIL_ATTACHMENTS,
      });
      await this.store.saveCode(input.purpose, email, codeHash, VERIFICATION_CODE_TTL_SECONDS);
    } catch (error: unknown) {
      await this.store.releaseSendSlot(input.purpose, email, true, nowMs);
      this.logger.error('验证码邮件发送失败', {
        event: 'verification.mail.failed',
        purpose: input.purpose,
        error,
      });
      throw error;
    }

    return { resendAfterSeconds: VERIFICATION_RESEND_COOLDOWN_SECONDS };
  }

  async peekVerify(email: string, code: string, purpose: VerificationPurpose): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedCode = code.trim();
    const expectedHash = this.hashCode(purpose, normalizedEmail, normalizedCode);
    const valid = await this.store.peekVerifyCode(purpose, normalizedEmail, expectedHash);
    if (!valid) {
      throw new AppError('USER_CODE_INVALID');
    }
  }

  async verifyAndConsume(email: string, code: string, purpose: VerificationPurpose): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedCode = code.trim();
    const expectedHash = this.hashCode(purpose, normalizedEmail, normalizedCode);
    const valid = await this.store.verifyAndConsumeCode(purpose, normalizedEmail, expectedHash);
    if (!valid) {
      throw new AppError('USER_CODE_INVALID');
    }
  }

  async invalidateReset(email: string): Promise<void> {
    await this.store.invalidateCode('reset_password', email.trim().toLowerCase());
  }

  private generateCode(): string {
    return String(randomInt(0, CODE_UPPER_BOUND)).padStart(VERIFICATION_CODE_LENGTH, '0');
  }

  private hashCode(purpose: VerificationPurpose, email: string, code: string): string {
    return createHmac('sha256', this.config.auth.jwtSecret)
      .update(`user-verification:${purpose}:${email}:${code}`)
      .digest('hex');
  }
}

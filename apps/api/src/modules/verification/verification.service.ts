import { createHmac, randomInt } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { metrics, SpanStatusCode, trace } from '@opentelemetry/api';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { MailService } from '#infra/mail/mail.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';

import { VERIFICATION_MAIL_ATTACHMENTS } from './verification-mail-assets.helper.ts';
import { renderUserCodeMailHtml } from './verification-mail-template.helper.ts';
import { VerificationStoreService } from './verification-store.service.ts';
import type { SendSlot } from './verification-store.service.ts';
import {
  VERIFICATION_BUSY_RETRY_AFTER_SECONDS,
  VERIFICATION_CODE_LENGTH,
  VERIFICATION_MAX_IN_FLIGHT,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
} from './verification.constants.ts';
import type { VerificationPurpose } from './verification.constants.ts';

export type { VerificationPurpose };

const CODE_UPPER_BOUND = 10 ** VERIFICATION_CODE_LENGTH;
const CODE_VALIDITY_LABEL = '10 分钟';
const SHUTDOWN_GRACE_MS = 15_000;
const VERIFICATION_TRACER = trace.getTracer('moelian.verification');

type DeliveryOutcome = 'sent' | 'expired' | 'send_failed' | 'activate_failed';

export interface SendVerificationCodeInput {
  email: string;
  purpose: VerificationPurpose;
  shouldDeliver: boolean;
}

const extractSafeErrorFields = (error: unknown): Record<string, string> => {
  if (!(error instanceof Error)) {
    return { error_name: 'UnknownError' };
  }
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  return {
    error_name: error.name,
    ...(code ? { error_code: code } : {}),
  };
};

@Injectable()
export class VerificationService implements OnModuleDestroy {
  private readonly inFlight = new Set<Promise<void>>();
  private readonly deliveriesCounter;
  private readonly deliveryDuration;
  private shuttingDown = false;

  constructor(
    private readonly store: VerificationStoreService,
    private readonly mail: MailService,
    private readonly config: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {
    const meter = metrics.getMeter('moelian.verification');
    this.deliveriesCounter = meter.createCounter('moelian.verification.mail.deliveries', {
      unit: '1',
    });
    this.deliveryDuration = meter.createHistogram('moelian.verification.mail.duration', {
      unit: 'ms',
    });
  }

  async sendCode(input: SendVerificationCodeInput): Promise<{ resendAfterSeconds: number }> {
    const email = input.email.trim().toLowerCase();
    this.assertAvailable();
    const result = await this.store.acquireSendSlot(input.purpose, email, input.shouldDeliver);
    if (!result.allowed) {
      if (result.reason === 'daily_limit') {
        throw new AppError('USER_MAIL_DAILY_LIMIT');
      }
      throw new AppError('TOO_MANY_REQUESTS', undefined, {
        data: { retryAfterSeconds: result.retryAfterSeconds },
      });
    }

    // 等待 Redis 时在途缓冲可能已满，或服务已开始停机。
    const { slot } = result;
    try {
      this.assertAvailable();
    } catch (error: unknown) {
      await this.releaseSlotSafely(slot);
      throw error;
    }
    if (input.shouldDeliver) {
      const task: Promise<void> = this.deliver(slot).finally(() => {
        this.inFlight.delete(task);
      });
      this.inFlight.add(task);
    }
    return { resendAfterSeconds: VERIFICATION_RESEND_COOLDOWN_SECONDS };
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    if (this.inFlight.size === 0) return;
    const timeout = Promise.withResolvers<void>();
    const timer = setTimeout(timeout.resolve, SHUTDOWN_GRACE_MS);
    try {
      await Promise.race([Promise.allSettled(this.inFlight), timeout.promise]);
      if (this.inFlight.size > 0) {
        this.logger.warn('验证码投递停机等待超时', {
          event: 'verification.mail.drain_timeout',
          pending: this.inFlight.size,
        });
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private assertAvailable(): void {
    if (this.shuttingDown) {
      throw new Error('验证码邮件服务正在停机');
    }
    this.mail.assertAvailable();
    if (this.inFlight.size >= VERIFICATION_MAX_IN_FLIGHT) {
      throw new AppError('TOO_MANY_REQUESTS', undefined, {
        data: { retryAfterSeconds: VERIFICATION_BUSY_RETRY_AFTER_SECONDS },
      });
    }
  }

  private async releaseSlotSafely(slot: SendSlot): Promise<void> {
    try {
      await this.store.releaseSendSlot(slot);
    } catch (error: unknown) {
      // 仅记录安全异常元信息，避免 Redis 命令或键名中的邮箱写入日志。
      this.logger.error('验证码配额释放失败', {
        event: 'verification.mail.release_failed',
        purpose: slot.purpose,
        ...extractSafeErrorFields(error),
      });
    }
  }

  private deliver(slot: SendSlot): Promise<void> {
    const { purpose, email } = slot;
    const startedAt = performance.now();
    const elapsedMs = (): number => Math.max(0, Math.round(performance.now() - startedAt));

    return VERIFICATION_TRACER.startActiveSpan(
      'verification.mail.deliver',
      { attributes: { 'verification.purpose': purpose } },
      async (span) => {
        let stage: 'send' | 'activate' = 'send';
        let outcome: DeliveryOutcome = 'sent';

        try {
          const code = this.generateCode();
          const title = purpose === 'register' ? '注册验证码' : '重置密码验证码';

          await this.mail.send({
            to: email,
            subject: `【moelian】${title}`,
            text: `【moelian】${title}：${code}（${CODE_VALIDITY_LABEL}内有效）。非本人操作请忽略。`,
            html: renderUserCodeMailHtml(code, CODE_VALIDITY_LABEL, title),
            attachments: VERIFICATION_MAIL_ATTACHMENTS,
          });

          stage = 'activate';
          const active = await this.store.confirmSendSlot(
            slot,
            this.hashCode(purpose, email, code),
          );
          const durationMs = elapsedMs();

          if (active) {
            this.logger.info('验证码已激活', {
              event: 'verification.mail.sent',
              purpose,
              duration_ms: durationMs,
            });
          } else {
            outcome = 'expired';
            this.logger.warn('验证码投递已过期或撤销', {
              event: 'verification.mail.expired',
              purpose,
              duration_ms: durationMs,
            });
          }
        } catch (error: unknown) {
          outcome = stage === 'send' ? 'send_failed' : 'activate_failed';
          span.setStatus({ code: SpanStatusCode.ERROR });
          // Redis 阶段异常可能带含邮箱的键名，仅记脱敏元信息；且发信成功后不回滚上游配额。
          if (stage === 'send') {
            span.recordException({
              name: error instanceof Error ? error.name : 'Error',
              message: error instanceof Error ? error.message : '验证码邮件发送失败',
            });
            this.logger.error('验证码邮件发送失败', {
              event: 'verification.mail.failed',
              purpose,
              stage,
              duration_ms: elapsedMs(),
              error,
            });
            await this.releaseSlotSafely(slot);
          } else {
            const safeFields = extractSafeErrorFields(error);
            span.recordException({
              name: safeFields.error_name ?? 'Error',
              message: '验证码激活失败',
            });
            this.logger.error('验证码激活失败', {
              event: 'verification.mail.failed',
              purpose,
              stage,
              duration_ms: elapsedMs(),
              ...safeFields,
            });
          }
        } finally {
          const durationMs = elapsedMs();
          const attrs = { purpose, outcome };
          span.setAttribute('verification.outcome', outcome);
          this.deliveriesCounter.add(1, attrs);
          this.deliveryDuration.record(durationMs, attrs);
          span.end();
        }
      },
    );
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

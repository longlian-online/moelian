import { Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { Transporter } from 'nodemailer';

import { AppConfigService } from '#infra/config/app-config.service.ts';

import { MailService } from './mail.service.ts';
import type { MailMessage } from './mail.service.ts';

const SMTP_FAILURE = 'SMTP 邮件发送失败';
const SMTP_TOTAL_TIMEOUT_MS = 10_000;
const SMTP_FAILURE_CODES = new Set([
  'EAUTH',
  'EENVELOPE',
  'EMESSAGE',
  'EDNS',
  'ECONNECTION',
  'ETIMEDOUT',
  'ESOCKET',
  'ETLS',
  'EREQUIRETLS',
  'ECONFIG',
]);

const toSmtpSendError = (error: unknown): Error => {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  return new Error(
    typeof code === 'string' && SMTP_FAILURE_CODES.has(code)
      ? `${SMTP_FAILURE}（${code}）`
      : SMTP_FAILURE,
  );
};

const isRecipientAccepted = (accepted: unknown, targetEmail: string): boolean => {
  if (!Array.isArray(accepted)) {
    return false;
  }
  const normalizedTarget = targetEmail.trim().toLowerCase();
  return accepted.some(
    (entry: unknown) =>
      typeof entry === 'string' && entry.trim().toLowerCase() === normalizedTarget,
  );
};

@Injectable()
export class SmtpMailService extends MailService implements OnModuleDestroy {
  private smtpTransport: Transporter | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly totalTimeoutMs = SMTP_TOTAL_TIMEOUT_MS,
  ) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    const transport = this.getSmtpTransport();
    const { promise: timeoutPromise, resolve: onTimeout } = Promise.withResolvers<'timeout'>();
    const timer = setTimeout(() => {
      onTimeout('timeout');
    }, this.totalTimeoutMs);

    try {
      // 将发信异常收敛为脱敏结果，避免超时胜出后底层 Promise 晚到拒绝触发未捕获异常。
      const sendOutcome = transport.sendMail({ ...message, from: this.config.mail.from }).then(
        (result) => ({ kind: 'sent' as const, result }),
        (error: unknown) => ({ kind: 'error' as const, error }),
      );

      const raceResult = await Promise.race([sendOutcome, timeoutPromise]);
      if (raceResult === 'timeout') {
        throw new Error(`${SMTP_FAILURE}（ETIMEDOUT）`);
      }
      if (raceResult.kind === 'error') {
        throw toSmtpSendError(raceResult.error);
      }
      if (!isRecipientAccepted(raceResult.result.accepted, message.to)) {
        throw new Error('SMTP 服务未接受收件地址');
      }
    } finally {
      clearTimeout(timer);
    }
  }

  onModuleDestroy(): void {
    if (typeof this.smtpTransport?.close === 'function') {
      this.smtpTransport.close();
    }
    this.smtpTransport = null;
  }

  private getSmtpTransport(): Transporter {
    if (this.smtpTransport) {
      return this.smtpTransport;
    }
    const { mail } = this.config;
    // 复用企微 SMTP 长连接池并限制并发与单次超时，避免高并发握手超时或触发服务端限频。
    this.smtpTransport = createTransport({
      pool: true,
      maxConnections: 3,
      maxMessages: 50,
      host: mail.host,
      port: mail.port,
      secure: mail.port === 465,
      requireTLS: mail.port !== 465,
      auth: { user: mail.user, pass: mail.password },
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 8_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    return this.smtpTransport;
  }
}

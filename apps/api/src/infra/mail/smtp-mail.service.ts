import { Injectable } from '@nestjs/common';
import type { BeforeApplicationShutdown } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { Transporter } from 'nodemailer';

import { AppConfigService } from '#infra/config/app-config.service.ts';

import { MAIL_MAX_IN_FLIGHT, MailService } from './mail.service.ts';
import type { MailMessage } from './mail.service.ts';

const SMTP_FAILURE = 'SMTP 邮件发送失败';
const SMTP_TOTAL_TIMEOUT_MS = 10_000;
const SMTP_POOL_MAX_MESSAGES = 50;
const SMTP_CONNECTION_TIMEOUT_MS = 5_000;
const SMTP_GREETING_TIMEOUT_MS = 5_000;
const SMTP_SOCKET_TIMEOUT_MS = 8_000;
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
export class SmtpMailService extends MailService implements BeforeApplicationShutdown {
  private smtpTransport: Transporter | null = null;
  private inFlight = 0;

  constructor(private readonly config: AppConfigService) {
    super();
  }

  assertAvailable(): void {
    if (this.inFlight >= MAIL_MAX_IN_FLIGHT) {
      throw new Error('SMTP 邮件服务繁忙');
    }
  }

  async send(message: MailMessage): Promise<void> {
    this.assertAvailable();
    const { promise: timeout, reject } = Promise.withResolvers<never>();
    const timer = setTimeout(() => {
      reject(new Error(`${SMTP_FAILURE}（ETIMEDOUT）`));
    }, SMTP_TOTAL_TIMEOUT_MS);
    try {
      await Promise.race([this.deliver(message), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  beforeApplicationShutdown(): void {
    // 验证码任务已在 onModuleDestroy 排空，剩余连接只可能属于已超时的投递。
    this.smtpTransport?.close({ force: true });
    this.smtpTransport = null;
  }

  // 调用方超时不会中止 sendMail，只有底层投递结束才能释放名额。
  private async deliver(message: MailMessage): Promise<void> {
    this.inFlight += 1;
    let accepted: unknown;
    try {
      const result = await this.getSmtpTransport().sendMail({
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(message.attachments ? { attachments: [...message.attachments] } : {}),
        from: this.config.mail.from,
      });
      accepted = result.accepted;
    } catch (error) {
      throw toSmtpSendError(error);
    } finally {
      this.inFlight -= 1;
    }
    if (!isRecipientAccepted(accepted, message.to)) {
      throw new Error('SMTP 服务未接受收件地址');
    }
  }

  private getSmtpTransport(): Transporter {
    if (this.smtpTransport) {
      return this.smtpTransport;
    }
    const { mail } = this.config;
    // 复用 SMTP 连接池并限制并发与单次超时，避免高并发重复握手或触发上游限频。
    this.smtpTransport = createTransport({
      pool: true,
      maxConnections: MAIL_MAX_IN_FLIGHT,
      maxMessages: SMTP_POOL_MAX_MESSAGES,
      maxRequeues: 0,
      host: mail.host,
      port: mail.port,
      secure: mail.secure,
      requireTLS: mail.requireTls,
      auth: { user: mail.user, pass: mail.password },
      connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
      greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
      socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    return this.smtpTransport;
  }
}

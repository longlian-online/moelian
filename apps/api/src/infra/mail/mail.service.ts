import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { Transporter } from 'nodemailer';

import { AppConfigService } from '#infra/config/app-config.service.ts';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

const SMTP_FAILURE = 'SMTP 邮件发送失败';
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

@Injectable()
export class MailService implements OnModuleDestroy {
  private smtpTransport: Transporter | null = null;

  constructor(private readonly config: AppConfigService) {}

  async send(message: MailMessage): Promise<'file' | 'smtp'> {
    const { mail } = this.config;
    if (mail.driver === 'file' && !this.config.isProduction) {
      await mkdir(mail.directory, { recursive: true });
      await writeFile(
        join(mail.directory, `${Date.now()}-${randomUUID()}.json`),
        JSON.stringify(message, null, 2),
        { encoding: 'utf8', mode: 0o600 },
      );
      return 'file';
    }
    if (mail.driver !== 'smtp') {
      throw new Error('邮件服务尚未配置');
    }

    const transport = this.getSmtpTransport();
    const result = await transport
      .sendMail({ ...message, from: mail.from })
      .catch((error: unknown) => {
        throw toSmtpSendError(error);
      });
    if (!Array.isArray(result.accepted) || !result.accepted.includes(message.to)) {
      throw new Error('SMTP 服务未接受收件地址');
    }
    return 'smtp';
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
    this.smtpTransport = createTransport({
      host: mail.host,
      port: mail.port,
      secure: mail.port === 465,
      requireTLS: mail.port !== 465,
      auth: { user: mail.user, pass: mail.password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    return this.smtpTransport;
  }
}

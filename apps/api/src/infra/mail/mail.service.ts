import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';

import { sendSmtpMail } from './smtp-mail.helper.ts';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

@Injectable()
export class MailService {
  constructor(private readonly config: AppConfigService) {}

  async send(message: MailMessage): Promise<'file' | 'smtp'> {
    const mail = this.config.mail;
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
    await sendSmtpMail(mail, message);
    return 'smtp';
  }
}

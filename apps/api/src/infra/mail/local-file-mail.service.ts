import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';

import { MailService } from './mail.service.ts';
import type { MailMessage } from './mail.service.ts';

@Injectable()
export class LocalFileMailService extends MailService {
  constructor(
    private readonly config: AppConfigService,
    private readonly logger?: AppLoggerService,
  ) {
    super();
  }

  assertAvailable(): void {
    if (this.config.isProduction) {
      throw new Error('生产环境禁止写入本地邮件文件');
    }
  }

  async send(message: MailMessage): Promise<void> {
    this.assertAvailable();
    const { directory } = this.config.mail;
    const filePath = join(directory, `${Date.now()}-${randomUUID()}.json`);
    await mkdir(directory, { recursive: true });
    const serialized = {
      ...message,
      ...(message.attachments
        ? {
            attachments: message.attachments.map(({ filename, cid, contentType, content }) => ({
              filename,
              cid,
              contentType,
              bytes: content.byteLength,
            })),
          }
        : {}),
    };
    await writeFile(filePath, JSON.stringify(serialized, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });

    if (this.config.nodeEnv === 'development') {
      this.logger?.info('本地邮件已写入', {
        event: 'mail.local.sent',
        to: message.to,
        subject: message.subject,
        text: message.text,
        file: filePath,
      });
    }
  }
}

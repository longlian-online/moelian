import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';

import { MailService } from './mail.service.ts';
import type { MailMessage } from './mail.service.ts';

@Injectable()
export class LocalFileMailService extends MailService {
  constructor(private readonly config: AppConfigService) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    if (this.config.isProduction) {
      throw new Error('生产环境禁止写入本地邮件文件');
    }
    const { directory } = this.config.mail;
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, `${Date.now()}-${randomUUID()}.json`),
      JSON.stringify(message, null, 2),
      { encoding: 'utf8', mode: 0o600 },
    );
  }
}

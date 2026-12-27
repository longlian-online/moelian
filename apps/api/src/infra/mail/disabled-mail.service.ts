import { Injectable } from '@nestjs/common';

import { MailService } from './mail.service.ts';
import type { MailMessage } from './mail.service.ts';

const MAIL_DISABLED = '邮件服务尚未配置';

@Injectable()
export class DisabledMailService extends MailService {
  assertAvailable(): void {
    throw new Error(MAIL_DISABLED);
  }

  send(_message: MailMessage): Promise<void> {
    return Promise.reject(new Error(MAIL_DISABLED));
  }
}

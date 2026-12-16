import { Injectable } from '@nestjs/common';

import { MailService } from './mail.service.ts';
import type { MailMessage } from './mail.service.ts';

@Injectable()
export class DisabledMailService extends MailService {
  send(_message: MailMessage): Promise<void> {
    return Promise.reject(new Error('邮件服务尚未配置'));
  }
}

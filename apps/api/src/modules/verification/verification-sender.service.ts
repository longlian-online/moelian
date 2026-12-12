import { Injectable, Logger } from '@nestjs/common';

import { MailService } from '#infra/mail/mail.service.ts';
import type { UserCodeBody } from '@moelian/contracts/user';

import { VerificationMapper } from './verification.mapper.ts';
import { VerificationRepository } from './verification.repository.ts';

const MAX_ACTIVE_SENDS = 10;

@Injectable()
export class VerificationSenderService {
  private active = 0;
  private readonly logger = new Logger(VerificationSenderService.name);

  constructor(
    private readonly mail: MailService,
    private readonly repository: VerificationRepository,
    private readonly mapper: VerificationMapper,
  ) {}

  start(id: string, email: string, code: string, purpose: UserCodeBody['purpose']): boolean {
    if (this.active >= MAX_ACTIVE_SENDS) return false;
    this.active++;
    void this.send(id, email, code, purpose)
      .catch(() => this.logger.error('验证码发送状态写入失败'))
      .finally(() => {
        this.active--;
      });
    return true;
  }

  private async send(
    id: string,
    email: string,
    code: string,
    purpose: UserCodeBody['purpose'],
  ): Promise<void> {
    let delivery: 'file' | 'smtp' | undefined;
    try {
      delivery = await this.mail.send(this.mapper.toVerificationMail(email, code, purpose));
    } catch {
      this.logger.warn('邮箱验证码发送失败');
    }
    await this.repository.finishVerification(id, delivery);
  }
}

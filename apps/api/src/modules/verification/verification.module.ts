import { Module } from '@nestjs/common';

import { MailModule } from '#infra/mail/mail.module.ts';

import { VerificationSenderService } from './verification-sender.service.ts';
import { VerificationMapper } from './verification.mapper.ts';
import { VerificationRepository } from './verification.repository.ts';
import { VerificationService } from './verification.service.ts';

@Module({
  imports: [MailModule],
  providers: [
    VerificationService,
    VerificationMapper,
    VerificationRepository,
    VerificationSenderService,
  ],
  exports: [VerificationService],
})
export class VerificationModule {}

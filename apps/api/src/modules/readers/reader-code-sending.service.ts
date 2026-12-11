import { randomInt, randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { MailService } from '#infra/mail/mail.service.ts';
import type { ReaderCodeResponse } from '@moelian/contracts/reader';

import { createReaderCodeMail } from './reader-code-mail.helper.ts';
import { ReaderCodeReservationService } from './reader-code-reservation.service.ts';
import { digestReaderCode } from './reader-code.helper.ts';
import { ReaderRegistrationFieldsService } from './reader-registration-fields.service.ts';
import { READER_CODE_COOLDOWN_SECONDS } from './readers.constants.ts';

@Injectable()
export class ReaderCodeSendingService {
  constructor(
    private readonly reservations: ReaderCodeReservationService,
    private readonly config: AppConfigService,
    private readonly mail: MailService,
    private readonly fields: ReaderRegistrationFieldsService,
  ) {}

  async send(email: string): Promise<ReaderCodeResponse> {
    await this.fields.assertEmailAvailable(email);
    const id = randomUUID();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const digest = digestReaderCode(this.config.auth.jwtSecret, email, id, code);
    await this.reservations.reserve(email, id, digest);
    try {
      const delivery = await this.mail.send(createReaderCodeMail(email, code));
      return { delivery, resendAfterSeconds: READER_CODE_COOLDOWN_SECONDS };
    } catch (error: unknown) {
      await this.reservations.release(email, id);
      throw error;
    }
  }
}

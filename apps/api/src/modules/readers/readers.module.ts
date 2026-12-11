import { Module } from '@nestjs/common';

import { MailModule } from '#infra/mail/mail.module.ts';
import { RedisModule } from '#infra/redis/redis.module.ts';

import { PublicReadersController } from './public-readers.controller.ts';
import { ReaderCodeConsumptionService } from './reader-code-consumption.service.ts';
import { ReaderCodeRedisReservationService } from './reader-code-redis-reservation.service.ts';
import { ReaderCodeRedisSettlementService } from './reader-code-redis-settlement.service.ts';
import { ReaderCodeRedisVerificationService } from './reader-code-redis-verification.service.ts';
import { ReaderCodeReservationService } from './reader-code-reservation.service.ts';
import { ReaderCodeSendingService } from './reader-code-sending.service.ts';
import { ReaderCodeTransactionService } from './reader-code-transaction.service.ts';
import { ReaderHttpService } from './reader-http.service.ts';
import { ReaderLoginService } from './reader-login.service.ts';
import { ReaderRegistrationFieldsController } from './reader-registration-fields.controller.ts';
import { ReaderRegistrationFieldsService } from './reader-registration-fields.service.ts';
import { ReaderRegistrationService } from './reader-registration.service.ts';
import { ReaderSessionLookupService } from './reader-session-lookup.service.ts';
import { ReaderSessionsController } from './reader-sessions.controller.ts';
import { ReaderSessionsService } from './reader-sessions.service.ts';
import { ReadersController } from './readers.controller.ts';

@Module({
  imports: [MailModule, RedisModule],
  controllers: [
    PublicReadersController,
    ReadersController,
    ReaderRegistrationFieldsController,
    ReaderSessionsController,
  ],
  providers: [
    ReaderCodeConsumptionService,
    ReaderCodeRedisReservationService,
    ReaderCodeRedisSettlementService,
    ReaderCodeRedisVerificationService,
    ReaderCodeReservationService,
    ReaderCodeSendingService,
    ReaderCodeTransactionService,
    ReaderHttpService,
    ReaderLoginService,
    ReaderRegistrationFieldsService,
    ReaderRegistrationService,
    ReaderSessionLookupService,
    ReaderSessionsService,
  ],
})
export class ReadersModule {}

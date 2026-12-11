import { Module } from '@nestjs/common';

import { MailModule } from '#infra/mail/mail.module.ts';

import { ReaderCodesService } from './reader-codes.service.ts';
import { ReaderSessionsService } from './reader-sessions.service.ts';
import { ReadersController } from './readers.controller.ts';
import { ReadersService } from './readers.service.ts';

@Module({
  imports: [MailModule],
  controllers: [ReadersController],
  providers: [ReadersService, ReaderCodesService, ReaderSessionsService],
  exports: [ReaderCodesService, ReaderSessionsService],
})
export class ReadersModule {}

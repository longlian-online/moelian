import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { VerificationModule } from '#modules/verification/verification.module.ts';

import { CleanupScheduler } from './cleanup.scheduler.ts';

@Module({
  imports: [ResourcesModule, SessionsModule, VerificationModule],
  providers: [CleanupScheduler],
})
export class CleanupModule {}

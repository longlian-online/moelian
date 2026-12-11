import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';

import { CleanupScheduler } from './cleanup.scheduler.ts';

@Module({
  imports: [ResourcesModule, SessionsModule],
  providers: [CleanupScheduler],
})
export class CleanupModule {}

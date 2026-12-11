import { Module } from '@nestjs/common';

import { ReadersModule } from '#modules/readers/readers.module.ts';
import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';

import { CleanupScheduler } from './cleanup.scheduler.ts';

@Module({
  imports: [ResourcesModule, SessionsModule, ReadersModule],
  providers: [CleanupScheduler],
})
export class CleanupModule {}

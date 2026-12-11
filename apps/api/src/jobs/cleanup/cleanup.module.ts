import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { UsersModule } from '#modules/users/users.module.ts';

import { CleanupScheduler } from './cleanup.scheduler.ts';

@Module({
  imports: [ResourcesModule, SessionsModule, UsersModule],
  providers: [CleanupScheduler],
})
export class CleanupModule {}

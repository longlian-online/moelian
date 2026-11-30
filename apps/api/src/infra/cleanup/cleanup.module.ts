import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { AuthModule } from '../../modules/auth/auth.module.ts';
import { ResourcesModule } from '../../modules/resources/resources.module.ts';
import { UploadsModule } from '../../modules/uploads/uploads.module.ts';
import { CleanupScheduler } from './cleanup.scheduler.ts';

@Module({
  imports: [ScheduleModule.forRoot(), UploadsModule, ResourcesModule, AuthModule],
  providers: [CleanupScheduler],
})
export class CleanupModule {}

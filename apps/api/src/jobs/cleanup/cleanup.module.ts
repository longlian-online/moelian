import { Module } from '@nestjs/common';

import { ResourcesModule } from '../../modules/resources/resources.module.ts';
import { SessionsModule } from '../../modules/sessions/sessions.module.ts';
import { UploadsModule } from '../../modules/uploads/uploads.module.ts';
import { CleanupScheduler } from './cleanup.scheduler.ts';

@Module({
  imports: [UploadsModule, ResourcesModule, SessionsModule],
  providers: [CleanupScheduler],
})
export class CleanupModule {}

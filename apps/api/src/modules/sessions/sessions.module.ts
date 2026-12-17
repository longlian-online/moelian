import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';

import { SessionsService } from './sessions.service.ts';
import { UserSessionsService } from './user-sessions.service.ts';

@Module({
  imports: [ResourcesModule],
  providers: [SessionsService, UserSessionsService],
  exports: [SessionsService, UserSessionsService],
})
export class SessionsModule {}

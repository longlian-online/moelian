import { Module } from '@nestjs/common';

import { SessionsService } from './sessions.service.ts';
import { UserSessionsService } from './user-sessions.service.ts';

@Module({
  providers: [SessionsService, UserSessionsService],
  exports: [SessionsService, UserSessionsService],
})
export class SessionsModule {}

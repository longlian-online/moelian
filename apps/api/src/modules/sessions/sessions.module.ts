import { Module } from '@nestjs/common';

import { UsersModule } from '#modules/users/users.module.ts';

import { SessionsController } from './sessions.controller.ts';
import { SessionsMapper } from './sessions.mapper.ts';
import { SessionsRepository } from './sessions.repository.ts';
import { SessionsService } from './sessions.service.ts';
import { UserSessionsService } from './user-sessions.service.ts';

@Module({
  imports: [UsersModule],
  controllers: [SessionsController],
  providers: [SessionsService, UserSessionsService, SessionsRepository, SessionsMapper],
  exports: [SessionsService, UserSessionsService],
})
export class SessionsModule {}

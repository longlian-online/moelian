import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';

import { AdminUsersController } from './admin-users.controller.ts';
import { UsersMapper } from './users.mapper.ts';
import { UsersService } from './users.service.ts';

@Module({
  imports: [ResourcesModule, SessionsModule],
  controllers: [AdminUsersController],
  providers: [UsersMapper, UsersService],
  exports: [UsersService],
})
export class UsersModule {}

import { Module } from '@nestjs/common';

import { AdminUsersController } from './admin-users.controller.ts';
import { UsersMapper } from './users.mapper.ts';
import { UsersRepository } from './users.repository.ts';
import { UsersService } from './users.service.ts';

@Module({
  controllers: [AdminUsersController],
  providers: [UsersRepository, UsersMapper, UsersService],
  exports: [UsersService],
})
export class UsersModule {}

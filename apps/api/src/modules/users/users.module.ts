import { Module } from '@nestjs/common';

import { ResourcesModule } from '../resources/resources.module.ts';
import { AdminUsersController } from './admin-users.controller.ts';
import { UsersMapper } from './users.mapper.ts';
import { UsersRepository } from './users.repository.ts';
import { UsersService } from './users.service.ts';

@Module({
  imports: [ResourcesModule],
  controllers: [AdminUsersController],
  providers: [UsersRepository, UsersMapper, UsersService],
  exports: [UsersService],
})
export class UsersModule {}

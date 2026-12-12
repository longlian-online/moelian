import { Module } from '@nestjs/common';

import { VerificationModule } from '#modules/verification/verification.module.ts';

import { UserPasswordsService } from './user-passwords.service.ts';
import { UsersController } from './users.controller.ts';
import { UsersMapper } from './users.mapper.ts';
import { UsersRepository } from './users.repository.ts';
import { UsersService } from './users.service.ts';

@Module({
  imports: [VerificationModule],
  controllers: [UsersController],
  providers: [UserPasswordsService, UsersService, UsersRepository, UsersMapper],
  exports: [UsersService, UserPasswordsService],
})
export class UsersModule {}

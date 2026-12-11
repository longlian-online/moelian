import { Module } from '@nestjs/common';

import { MailModule } from '#infra/mail/mail.module.ts';

import { UsersController } from './users.controller.ts';
import { UsersMapper } from './users.mapper.ts';
import { UsersRepository } from './users.repository.ts';
import { UsersService } from './users.service.ts';

@Module({
  imports: [MailModule],
  controllers: [UsersController],
  providers: [UsersService, UsersRepository, UsersMapper],
  exports: [UsersService],
})
export class UsersModule {}

import { Module } from '@nestjs/common';

import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { VerificationModule } from '#modules/verification/verification.module.ts';

import { UsersService } from './users.service.ts';

@Module({
  imports: [SessionsModule, VerificationModule],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}

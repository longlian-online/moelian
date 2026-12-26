import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { VerificationModule } from '#modules/verification/verification.module.ts';

import { UserAvatarService } from './user-avatar.service.ts';
import { UsersService } from './users.service.ts';

@Module({
  imports: [ResourcesModule, SessionsModule, VerificationModule],
  providers: [UserAvatarService, UsersService],
  exports: [UserAvatarService, UsersService],
})
export class UsersModule {}

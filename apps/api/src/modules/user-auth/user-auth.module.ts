import { Module } from '@nestjs/common';

import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { UsersModule } from '#modules/users/users.module.ts';

import { UserAuthController } from './user-auth.controller.ts';
import { UserAuthService } from './user-auth.service.ts';

@Module({
  imports: [UsersModule, SessionsModule],
  controllers: [UserAuthController],
  providers: [UserAuthService],
})
export class UserAuthModule {}

import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { UsersModule } from '#modules/users/users.module.ts';

import { AuthController } from './auth.controller.ts';
import { AuthMapper } from './auth.mapper.ts';
import { AuthService } from './auth.service.ts';
import { TokenService } from './token.service.ts';

@Module({
  imports: [UsersModule, ResourcesModule, SessionsModule],
  controllers: [AuthController],
  providers: [TokenService, AuthMapper, AuthService],
  exports: [AuthService],
})
export class AuthModule {}

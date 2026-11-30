import { Module } from '@nestjs/common';

import { UsersModule } from '../users/users.module.ts';
import { AuthController } from './auth.controller.ts';
import { AuthMapper } from './auth.mapper.ts';
import { AuthRepository } from './auth.repository.ts';
import { AuthService } from './auth.service.ts';
import { TokenService } from './token.service.ts';

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [TokenService, AuthRepository, AuthMapper, AuthService],
  exports: [AuthService],
})
export class AuthModule {}

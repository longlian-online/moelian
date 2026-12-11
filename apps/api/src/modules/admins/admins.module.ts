import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';

import { AdminAdminsController } from './admin-admins.controller.ts';
import { AdminsMapper } from './admins.mapper.ts';
import { AdminsService } from './admins.service.ts';

@Module({
  imports: [ResourcesModule, SessionsModule],
  controllers: [AdminAdminsController],
  providers: [AdminsMapper, AdminsService],
  exports: [AdminsService],
})
export class AdminsModule {}

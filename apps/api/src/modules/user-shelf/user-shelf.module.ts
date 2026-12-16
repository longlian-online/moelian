import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';

import { UserHistoryService } from './user-history.service.ts';
import { UserShelfController } from './user-shelf.controller.ts';
import { UserShelfMapper } from './user-shelf.mapper.ts';
import { UserShelfRepository } from './user-shelf.repository.ts';
import { UserShelfService } from './user-shelf.service.ts';

@Module({
  imports: [ResourcesModule],
  controllers: [UserShelfController],
  providers: [UserShelfRepository, UserShelfMapper, UserShelfService, UserHistoryService],
  exports: [UserShelfService, UserHistoryService],
})
export class UserShelfModule {}

import { Module } from '@nestjs/common';

import { ResourcesModule } from '../resources/resources.module.ts';
import { AdminTagsController } from './admin-tags.controller.ts';
import { PublicTagsController } from './public-tags.controller.ts';
import { TagsMapper } from './tags.mapper.ts';
import { TagsRepository } from './tags.repository.ts';
import { TagsService } from './tags.service.ts';

@Module({
  imports: [ResourcesModule],
  controllers: [PublicTagsController, AdminTagsController],
  providers: [TagsRepository, TagsMapper, TagsService],
  exports: [TagsService],
})
export class TagsModule {}

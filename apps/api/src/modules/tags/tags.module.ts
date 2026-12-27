import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { WorksModule } from '#modules/works/works.module.ts';

import { AdminTagsController } from './admin-tags.controller.ts';
import { PublicTagsController } from './public-tags.controller.ts';
import { TagsMapper } from './tags.mapper.ts';
import { TagsService } from './tags.service.ts';

@Module({
  imports: [ResourcesModule, WorksModule],
  controllers: [PublicTagsController, AdminTagsController],
  providers: [TagsMapper, TagsService],
  exports: [TagsService],
})
export class TagsModule {}

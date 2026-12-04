import { Module } from '@nestjs/common';

import { AnalyticsModule } from '#modules/analytics/analytics.module.ts';
import { ChaptersModule } from '#modules/chapters/chapters.module.ts';
import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { TagsModule } from '#modules/tags/tags.module.ts';

import { AdminWorksController } from './admin-works.controller.ts';
import { PublicWorksController } from './public-works.controller.ts';
import { WorksMapper } from './works.mapper.ts';
import { WorksRepository } from './works.repository.ts';
import { WorksService } from './works.service.ts';

@Module({
  imports: [ChaptersModule, TagsModule, ResourcesModule, AnalyticsModule],
  controllers: [PublicWorksController, AdminWorksController],
  providers: [WorksRepository, WorksMapper, WorksService],
  exports: [WorksService],
})
export class WorksModule {}

import { Module } from '@nestjs/common';

import { AnalyticsModule } from '#modules/analytics/analytics.module.ts';
import { ResourcesModule } from '#modules/resources/resources.module.ts';

import { AdminWorksController } from './admin-works.controller.ts';
import { PublicWorksController } from './public-works.controller.ts';
import { WorkSubmissionService } from './work-submission.service.ts';
import { WorksMapper } from './works.mapper.ts';
import { WorksRepository } from './works.repository.ts';
import { WorksService } from './works.service.ts';

@Module({
  imports: [ResourcesModule, AnalyticsModule],
  controllers: [PublicWorksController, AdminWorksController],
  providers: [WorksRepository, WorksMapper, WorksService, WorkSubmissionService],
  exports: [WorksService, WorkSubmissionService],
})
export class WorksModule {}

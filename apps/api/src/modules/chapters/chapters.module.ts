import { Module } from '@nestjs/common';

import { AnalyticsModule } from '../analytics/analytics.module.ts';
import { ResourcesModule } from '../resources/resources.module.ts';
import { AdminChaptersController } from './admin-chapters.controller.ts';
import { ChaptersMapper } from './chapters.mapper.ts';
import { ChaptersRepository } from './chapters.repository.ts';
import { ChaptersService } from './chapters.service.ts';
import { PublicChaptersController } from './public-chapters.controller.ts';

@Module({
  imports: [ResourcesModule, AnalyticsModule],
  controllers: [PublicChaptersController, AdminChaptersController],
  providers: [ChaptersRepository, ChaptersMapper, ChaptersService],
  exports: [ChaptersService],
})
export class ChaptersModule {}

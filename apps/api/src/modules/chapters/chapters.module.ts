import { Module } from '@nestjs/common';

import { AnalyticsModule } from '#modules/analytics/analytics.module.ts';
import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { WorksModule } from '#modules/works/works.module.ts';

import { AdminChaptersController } from './admin-chapters.controller.ts';
import { ChapterUploadService } from './chapter-upload.service.ts';
import { ChaptersMapper } from './chapters.mapper.ts';
import { ChaptersService } from './chapters.service.ts';
import { PublicChaptersController } from './public-chapters.controller.ts';

@Module({
  imports: [WorksModule, ResourcesModule, AnalyticsModule],
  controllers: [PublicChaptersController, AdminChaptersController],
  providers: [ChaptersMapper, ChaptersService, ChapterUploadService],
  exports: [ChaptersService, ChapterUploadService],
})
export class ChaptersModule {}

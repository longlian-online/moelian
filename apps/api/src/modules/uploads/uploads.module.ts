import { Module } from '@nestjs/common';

import { ChaptersModule } from '#modules/chapters/chapters.module.ts';
import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { WorksModule } from '#modules/works/works.module.ts';

import { AdminUploadsController } from './admin-uploads.controller.ts';
import { StagingPromoteService } from './staging-promote.service.ts';
import { StagingUnitsService } from './staging-units.service.ts';
import { UploadsMapper } from './uploads.mapper.ts';

@Module({
  imports: [ResourcesModule, WorksModule, ChaptersModule],
  controllers: [AdminUploadsController],
  providers: [UploadsMapper, StagingUnitsService, StagingPromoteService],
  exports: [StagingUnitsService],
})
export class UploadsModule {}

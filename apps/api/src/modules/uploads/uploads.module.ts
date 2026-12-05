import { Module } from '@nestjs/common';

import { ChaptersModule } from '#modules/chapters/chapters.module.ts';
import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { WorksModule } from '#modules/works/works.module.ts';

import { AdminUploadsController } from './admin-uploads.controller.ts';
import { UploadsMapper } from './uploads.mapper.ts';
import { UploadsService } from './uploads.service.ts';

@Module({
  imports: [ResourcesModule, WorksModule, ChaptersModule],
  controllers: [AdminUploadsController],
  providers: [UploadsMapper, UploadsService],
  exports: [UploadsService],
})
export class UploadsModule {}

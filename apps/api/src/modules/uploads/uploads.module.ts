import { Module } from '@nestjs/common';

import { ChaptersModule } from '../chapters/chapters.module.ts';
import { ResourcesModule } from '../resources/resources.module.ts';
import { AdminUploadsController } from './admin-uploads.controller.ts';
import { UploadsMapper } from './uploads.mapper.ts';
import { UploadsRepository } from './uploads.repository.ts';
import { UploadsService } from './uploads.service.ts';

@Module({
  imports: [ResourcesModule, ChaptersModule],
  controllers: [AdminUploadsController],
  providers: [UploadsRepository, UploadsMapper, UploadsService],
  exports: [UploadsService],
})
export class UploadsModule {}

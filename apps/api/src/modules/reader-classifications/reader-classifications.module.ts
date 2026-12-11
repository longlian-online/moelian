import { Module } from '@nestjs/common';

import { ChaptersModule } from '#modules/chapters/chapters.module.ts';
import { TagsModule } from '#modules/tags/tags.module.ts';

import { AdminReaderClassificationsController } from './admin-reader-classifications.controller.ts';
import { PublicReaderClassificationsController } from './public-reader-classifications.controller.ts';
import { ReaderClassificationsMapper } from './reader-classifications.mapper.ts';
import { ReaderClassificationsService } from './reader-classifications.service.ts';

@Module({
  imports: [TagsModule, ChaptersModule],
  controllers: [PublicReaderClassificationsController, AdminReaderClassificationsController],
  providers: [ReaderClassificationsMapper, ReaderClassificationsService],
  exports: [ReaderClassificationsService],
})
export class ReaderClassificationsModule {}

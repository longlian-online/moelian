import { Module } from '@nestjs/common';

import { ChaptersModule } from '../chapters/chapters.module.ts';
import { TagsModule } from '../tags/tags.module.ts';
import { AdminReaderClassificationController } from './admin-reader-classification.controller.ts';
import { PublicReaderClassificationController } from './public-reader-classification.controller.ts';
import { ReaderClassificationMapper } from './reader-classification.mapper.ts';
import { ReaderClassificationRepository } from './reader-classification.repository.ts';
import { ReaderClassificationService } from './reader-classification.service.ts';

@Module({
  imports: [TagsModule, ChaptersModule],
  controllers: [PublicReaderClassificationController, AdminReaderClassificationController],
  providers: [
    ReaderClassificationRepository,
    ReaderClassificationMapper,
    ReaderClassificationService,
  ],
  exports: [ReaderClassificationService],
})
export class ReaderClassificationModule {}

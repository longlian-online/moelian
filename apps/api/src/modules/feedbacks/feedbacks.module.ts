import { Module } from '@nestjs/common';

import { AdminFeedbacksController } from './admin-feedbacks.controller.ts';
import { FeedbacksMapper } from './feedbacks.mapper.ts';
import { FeedbacksService } from './feedbacks.service.ts';
import { PublicFeedbacksController } from './public-feedbacks.controller.ts';

@Module({
  controllers: [PublicFeedbacksController, AdminFeedbacksController],
  providers: [FeedbacksMapper, FeedbacksService],
  exports: [FeedbacksService],
})
export class FeedbacksModule {}

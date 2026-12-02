import { Module } from '@nestjs/common';

import { AdminFeedbacksController } from './admin-feedbacks.controller.ts';
import { FeedbackMapper } from './feedback.mapper.ts';
import { FeedbackService } from './feedback.service.ts';
import { PublicFeedbacksController } from './public-feedbacks.controller.ts';

@Module({
  controllers: [PublicFeedbacksController, AdminFeedbacksController],
  providers: [FeedbackMapper, FeedbackService],
  exports: [FeedbackService],
})
export class FeedbackModule {}

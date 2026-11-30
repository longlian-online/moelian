import { Controller, Res } from '@nestjs/common';
import type { NodeResponse } from '@nestjs/platform-node';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { adminFeedbacksContract } from '@moelian/contracts/admin';

import { FeedbackService } from './feedback.service.ts';

@Controller()
export class AdminFeedbacksController {
  constructor(private readonly feedbackService: FeedbackService) {}

  @Implement(adminFeedbacksContract.list)
  list(@Res({ passthrough: true }) res: NodeResponse) {
    return implement(adminFeedbacksContract.list).handler(async ({ input }) => {
      res.setHeader('Cache-Control', 'private, no-store');
      return this.feedbackService.list(input.query);
    });
  }
}

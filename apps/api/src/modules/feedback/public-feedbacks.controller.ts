import { Controller } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { publicFeedbacksContract } from '@moelian/contracts/public';

import { Public } from '../../infra/security/auth.decorators.ts';
import { FeedbackService } from './feedback.service.ts';

@Controller()
export class PublicFeedbacksController {
  constructor(private readonly feedbackService: FeedbackService) {}

  @Public()
  @Throttle({ default: { limit: 3, ttl: 10 * 60 * 1000 } })
  @Implement(publicFeedbacksContract.submit)
  submit() {
    return implement(publicFeedbacksContract.submit).handler(async ({ input }) => {
      await this.feedbackService.submit(input.body);
    });
  }
}

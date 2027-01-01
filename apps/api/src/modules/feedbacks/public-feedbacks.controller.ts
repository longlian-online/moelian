import { Controller } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { publicFeedbacksContract } from '@moelian/contracts/public';

import { FeedbacksService } from './feedbacks.service.ts';

@Controller()
export class PublicFeedbacksController {
  constructor(private readonly feedbacksService: FeedbacksService) {}

  @Public()
  @Throttle({ default: { limit: 3, ttl: 10 * 60 * 1000 } })
  @Implement(publicFeedbacksContract.submit)
  submit() {
    return implement(publicFeedbacksContract.submit).handler(async ({ input }) => {
      await this.feedbacksService.submit(input.body);
    });
  }
}

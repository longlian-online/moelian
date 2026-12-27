import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { publicContract } from '@moelian/contracts/public';

import { RecommendationsService } from './recommendations.service.ts';

@Controller()
@Public()
export class PublicRecommendationsController {
  constructor(private readonly recommendationsService: RecommendationsService) {}

  @Implement(publicContract.recommendations.feed)
  feed() {
    return implement(publicContract.recommendations.feed).handler(({ input }) =>
      this.recommendationsService.getPublicFeed(input.query),
    );
  }

  @Implement(publicContract.recommendations.dismiss)
  dismiss() {
    return implement(publicContract.recommendations.dismiss).handler(({ input }) =>
      this.recommendationsService.dismissWork(input.body),
    );
  }
}

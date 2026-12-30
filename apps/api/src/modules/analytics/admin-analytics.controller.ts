import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { adminContract } from '@moelian/contracts/admin';

import { AnalyticsQueryService } from './analytics-query.service.ts';

@Controller()
export class AdminAnalyticsController {
  constructor(private readonly queryService: AnalyticsQueryService) {}

  @Implement(adminContract.analytics.overview)
  overview() {
    return implement(adminContract.analytics.overview).handler(({ input }) =>
      this.queryService.getOverview(input.query),
    );
  }

  @Implement(adminContract.analytics.pulse)
  pulse() {
    return implement(adminContract.analytics.pulse).handler(() => this.queryService.getPulse());
  }

  @Implement(adminContract.analytics.works)
  works() {
    return implement(adminContract.analytics.works).handler(({ input }) =>
      this.queryService.getWorks(input.query),
    );
  }

  @Implement(adminContract.analytics.workDetail)
  workDetail() {
    return implement(adminContract.analytics.workDetail).handler(({ input }) =>
      this.queryService.getWorkDetail(input.query, input.params.id),
    );
  }

  @Implement(adminContract.analytics.workChapters)
  workChapters() {
    return implement(adminContract.analytics.workChapters).handler(({ input }) =>
      this.queryService.getWorkChapters(input.query, input.params.id),
    );
  }

  @Implement(adminContract.analytics.rankings)
  rankings() {
    return implement(adminContract.analytics.rankings).handler(({ input }) =>
      this.queryService.getRankings(input.query),
    );
  }
}

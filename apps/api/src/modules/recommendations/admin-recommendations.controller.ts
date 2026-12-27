import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { adminContract } from '@moelian/contracts/admin';

import { RecommendationConfigService } from './recommendation-config.service.ts';
import { RecommendationHeatService } from './recommendation-heat.service.ts';
import { RecommendationMetricsService } from './recommendation-metrics.service.ts';
import { RecommendationsService } from './recommendations.service.ts';

@Controller()
export class AdminRecommendationsController {
  constructor(
    private readonly configService: RecommendationConfigService,
    private readonly heatService: RecommendationHeatService,
    private readonly metricsService: RecommendationMetricsService,
    private readonly recommendationsService: RecommendationsService,
  ) {}

  @Implement(adminContract.recommendations.getConfig)
  getConfig() {
    return implement(adminContract.recommendations.getConfig).handler(() =>
      this.configService.getAdminConfigState(),
    );
  }

  @Implement(adminContract.recommendations.updateConfig)
  updateConfig(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminContract.recommendations.updateConfig).handler(({ input }) =>
      this.configService.updateConfig(input.body, admin.id),
    );
  }

  @Implement(adminContract.recommendations.listVersions)
  listVersions() {
    return implement(adminContract.recommendations.listVersions).handler(({ input }) =>
      this.configService.listVersions(input.query),
    );
  }

  @Implement(adminContract.recommendations.rollbackVersion)
  rollbackVersion(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminContract.recommendations.rollbackVersion).handler(({ input }) =>
      this.configService.rollbackToVersion(input.params.version, admin.id),
    );
  }

  @Implement(adminContract.recommendations.previewFeed)
  previewFeed() {
    return implement(adminContract.recommendations.previewFeed).handler(({ input }) =>
      this.recommendationsService.previewFeed(input.body),
    );
  }

  @Implement(adminContract.recommendations.previewHot)
  previewHot() {
    return implement(adminContract.recommendations.previewHot).handler(({ input }) =>
      this.heatService.previewHotRankings(input.body),
    );
  }

  @Implement(adminContract.recommendations.getMetrics)
  getMetrics() {
    return implement(adminContract.recommendations.getMetrics).handler(({ input }) =>
      this.metricsService.getAdminMetrics(input.query),
    );
  }
}

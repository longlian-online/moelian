import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { adminContract } from '@moelian/contracts/admin';

import { RateLimitConfigService } from './rate-limit-config.service.ts';
import { RateLimitMetricsService } from './rate-limit-metrics.service.ts';

@Controller()
export class AdminRateLimitsController {
  constructor(
    private readonly configService: RateLimitConfigService,
    private readonly metricsService: RateLimitMetricsService,
  ) {}

  @Implement(adminContract.rateLimits.getConfig)
  getConfig() {
    return implement(adminContract.rateLimits.getConfig).handler(async () => {
      const state = await this.configService.getAdminConfigState();
      const liveBudgets = await this.metricsService.getLiveBudgets(state.config);
      return { ...state, liveBudgets };
    });
  }

  @Implement(adminContract.rateLimits.updateConfig)
  updateConfig(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminContract.rateLimits.updateConfig).handler(async ({ input }) => {
      const state = await this.configService.updateConfig(input.body, admin.id);
      const liveBudgets = await this.metricsService.getLiveBudgets(state.config);
      return { ...state, liveBudgets };
    });
  }

  @Implement(adminContract.rateLimits.listVersions)
  listVersions() {
    return implement(adminContract.rateLimits.listVersions).handler(({ input }) =>
      this.configService.listVersions(input.query),
    );
  }

  @Implement(adminContract.rateLimits.rollbackVersion)
  rollbackVersion(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminContract.rateLimits.rollbackVersion).handler(async ({ input }) => {
      const state = await this.configService.rollbackToVersion(input.params.version, admin.id);
      const liveBudgets = await this.metricsService.getLiveBudgets(state.config);
      return { ...state, liveBudgets };
    });
  }

  @Implement(adminContract.rateLimits.getMetrics)
  getMetrics() {
    return implement(adminContract.rateLimits.getMetrics).handler(({ input }) =>
      this.metricsService.getAdminMetrics(input.query),
    );
  }
}

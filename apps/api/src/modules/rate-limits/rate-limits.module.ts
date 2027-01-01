import { Module } from '@nestjs/common';

import { AppConfigsModule } from '#modules/app-configs/app-configs.module.ts';

import { AdminRateLimitsController } from './admin-rate-limits.controller.ts';
import { RateLimitConfigService } from './rate-limit-config.service.ts';
import { RateLimitEvaluatorService } from './rate-limit-evaluator.service.ts';
import { RateLimitMetricsService } from './rate-limit-metrics.service.ts';
import { RateLimitsMapper } from './rate-limits.mapper.ts';

@Module({
  imports: [AppConfigsModule],
  controllers: [AdminRateLimitsController],
  providers: [
    RateLimitsMapper,
    RateLimitConfigService,
    RateLimitMetricsService,
    RateLimitEvaluatorService,
  ],
  exports: [RateLimitConfigService, RateLimitMetricsService, RateLimitEvaluatorService],
})
export class RateLimitsModule {}

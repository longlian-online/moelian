import { Module } from '@nestjs/common';

import { AppConfigsModule } from '#modules/app-configs/app-configs.module.ts';

import { AdminRateLimitsController } from './admin-rate-limits.controller.ts';
import { PublicRateLimitService } from './public-rate-limit.service.ts';
import { RateLimitConfigService } from './rate-limit-config.service.ts';
import { RateLimitMetricsService } from './rate-limit-metrics.service.ts';
import { RateLimitsMapper } from './rate-limits.mapper.ts';

@Module({
  imports: [AppConfigsModule],
  controllers: [AdminRateLimitsController],
  providers: [
    RateLimitsMapper,
    RateLimitConfigService,
    RateLimitMetricsService,
    PublicRateLimitService,
  ],
  exports: [RateLimitConfigService, RateLimitMetricsService, PublicRateLimitService],
})
export class RateLimitsModule {}

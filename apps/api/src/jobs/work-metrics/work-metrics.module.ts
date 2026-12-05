import { Module } from '@nestjs/common';

import { AnalyticsModule } from '#modules/analytics/analytics.module.ts';

import { WorkMetricsScheduler } from './work-metrics.scheduler.ts';

@Module({
  imports: [AnalyticsModule],
  providers: [WorkMetricsScheduler],
})
export class WorkMetricsModule {}

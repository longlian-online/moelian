import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AnalyticsMetricsService } from '#modules/analytics/analytics-metrics.service.ts';
import type { WorkHourlyMetricRefreshResult } from '#modules/analytics/analytics-metrics.service.ts';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';

@Injectable()
export class WorkMetricsScheduler {
  constructor(
    private readonly config: AppConfigService,
    private readonly metricsService: AnalyticsMetricsService,
    private readonly logger: AppLoggerService,
  ) {}

  @Cron('0 5 * * * *', {
    name: 'moelian-work-hourly-metrics',
    timeZone: SITE_TIME_ZONE,
  })
  async handleHourlyMetrics(): Promise<WorkHourlyMetricRefreshResult | null> {
    if (!this.config.cron.enabled) {
      return null;
    }
    try {
      return await this.runRefresh();
    } catch (error: unknown) {
      this.logger.error('作品小时热度汇总任务执行失败', {
        event: 'work_metrics.run.failed',
        error,
      });
      return null;
    }
  }

  async runRefresh(targetHour?: Date): Promise<WorkHourlyMetricRefreshResult> {
    this.logger.info('开始执行作品小时热度汇总任务', { event: 'work_metrics.run.started' });
    const result = await this.metricsService.refreshHourlyMetrics(targetHour);
    this.logger.info('作品小时热度汇总任务执行完成', {
      event: 'work_metrics.run.completed',
      stat_hour: result.statHour.toISOString(),
      work_count: result.workCount,
    });
    return result;
  }
}

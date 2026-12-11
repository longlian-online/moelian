import { Injectable, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { JobRegistryService } from '#infra/scheduler/job-registry.service.ts';
import type { ScheduledJobSpec } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import type { JobExecutionResult } from '#infra/scheduler/job-runner.service.ts';
import { AnalyticsMetricsService } from '#modules/analytics/analytics-metrics.service.ts';
import type { WorkHourlyMetricRefreshResult } from '#modules/analytics/analytics-metrics.service.ts';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';

export const WORK_METRICS_HOURLY_JOB = 'work-metrics.hourly';

@Injectable()
export class WorkMetricsScheduler implements OnModuleInit {
  private readonly spec: ScheduledJobSpec<WorkHourlyMetricRefreshResult>;

  constructor(
    private readonly jobRunner: JobRunnerService,
    private readonly jobRegistry: JobRegistryService,
    private readonly metricsService: AnalyticsMetricsService,
  ) {
    this.spec = {
      name: WORK_METRICS_HOURLY_JOB,
      allowManualTrigger: true,
      run: (runAt) => this.metricsService.refreshHourlyMetrics(runAt),
    };
  }

  onModuleInit(): void {
    this.jobRegistry.register(this.spec);
  }

  @Cron('0 5 * * * *', {
    name: WORK_METRICS_HOURLY_JOB,
    timeZone: SITE_TIME_ZONE,
  })
  handleHourlyMetrics(): Promise<JobExecutionResult<WorkHourlyMetricRefreshResult>> {
    return this.jobRunner.execute(this.spec, {
      trigger: 'cron',
      runAt: new Date(),
    });
  }
}

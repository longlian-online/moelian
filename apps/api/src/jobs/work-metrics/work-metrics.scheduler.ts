import { Injectable, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { JobRegistryService } from '#infra/scheduler/job-registry.service.ts';
import type { RegisteredScheduledJobSpec } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import type { JobExecutionResult } from '#infra/scheduler/job-runner.service.ts';
import { AnalyticsMetricsService } from '#modules/analytics/analytics-metrics.service.ts';
import type { AdminJobResultSummary } from '@moelian/contracts/admin';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';

export const WORK_METRICS_HOURLY_JOB = 'work-metrics.hourly';

export interface WorkMetricsHourlyJobResult extends AdminJobResultSummary {
  statHour: string;
  workCount: number;
}

@Injectable()
export class WorkMetricsScheduler implements OnModuleInit {
  private spec!: RegisteredScheduledJobSpec<WorkMetricsHourlyJobResult>;

  constructor(
    private readonly jobRunner: JobRunnerService,
    private readonly jobRegistry: JobRegistryService,
    private readonly metricsService: AnalyticsMetricsService,
  ) {}

  onModuleInit(): void {
    this.spec = this.jobRegistry.register({
      name: WORK_METRICS_HOURLY_JOB,
      allowManualTrigger: true,
      run: async (runAt) => {
        const result = await this.metricsService.refreshHourlyMetrics(runAt);
        return {
          statHour: result.statHour.toISOString(),
          workCount: result.workCount,
        };
      },
    });
  }

  @Cron('0 5 * * * *', {
    name: WORK_METRICS_HOURLY_JOB,
    timeZone: SITE_TIME_ZONE,
  })
  handleHourlyMetrics(): Promise<JobExecutionResult<WorkMetricsHourlyJobResult>> {
    return this.jobRunner.execute(this.spec, {
      trigger: 'cron',
      runAt: new Date(),
    });
  }
}

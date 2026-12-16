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
export const WORK_METRICS_DAILY_JOB = 'work-metrics.daily';
export const WORK_METRICS_WEEKLY_JOB = 'work-metrics.weekly';

export interface WorkMetricsHourlyJobResult extends AdminJobResultSummary {
  statHour: string;
  workCount: number;
}

export interface WorkMetricsDailyJobResult extends AdminJobResultSummary {
  statDate: string;
  workCount: number;
}

export interface WorkMetricsWeeklyJobResult extends AdminJobResultSummary {
  statWeek: string;
  workCount: number;
}

@Injectable()
export class WorkMetricsScheduler implements OnModuleInit {
  private hourlySpec!: RegisteredScheduledJobSpec<WorkMetricsHourlyJobResult>;
  private dailySpec!: RegisteredScheduledJobSpec<WorkMetricsDailyJobResult>;
  private weeklySpec!: RegisteredScheduledJobSpec<WorkMetricsWeeklyJobResult>;

  constructor(
    private readonly jobRunner: JobRunnerService,
    private readonly jobRegistry: JobRegistryService,
    private readonly metricsService: AnalyticsMetricsService,
  ) {}

  onModuleInit(): void {
    this.hourlySpec = this.jobRegistry.register({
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

    this.dailySpec = this.jobRegistry.register({
      name: WORK_METRICS_DAILY_JOB,
      allowManualTrigger: true,
      run: async (runAt) => {
        const result = await this.metricsService.refreshDailyMetrics(runAt);
        return {
          statDate: result.statDate,
          workCount: result.workCount,
        };
      },
    });

    this.weeklySpec = this.jobRegistry.register({
      name: WORK_METRICS_WEEKLY_JOB,
      allowManualTrigger: true,
      run: async (runAt) => {
        const result = await this.metricsService.refreshWeeklyMetrics(runAt);
        return {
          statWeek: result.statWeekDate,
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
    return this.jobRunner.execute(this.hourlySpec, {
      trigger: 'cron',
      runAt: new Date(),
    });
  }

  @Cron('0 10 0 * * *', {
    name: WORK_METRICS_DAILY_JOB,
    timeZone: SITE_TIME_ZONE,
  })
  handleDailyMetrics(): Promise<JobExecutionResult<WorkMetricsDailyJobResult>> {
    return this.jobRunner.execute(this.dailySpec, {
      trigger: 'cron',
      runAt: new Date(),
    });
  }

  @Cron('0 15 0 * * 1', {
    name: WORK_METRICS_WEEKLY_JOB,
    timeZone: SITE_TIME_ZONE,
  })
  handleWeeklyMetrics(): Promise<JobExecutionResult<WorkMetricsWeeklyJobResult>> {
    return this.jobRunner.execute(this.weeklySpec, {
      trigger: 'cron',
      runAt: new Date(),
    });
  }
}

import { Injectable, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { JobRegistryService } from '#infra/scheduler/job-registry.service.ts';
import type { RegisteredScheduledJobSpec } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import type { JobExecutionResult } from '#infra/scheduler/job-runner.service.ts';
import { RecommendationHeatService } from '#modules/recommendations/recommendation-heat.service.ts';
import { RecommendationMetricsService } from '#modules/recommendations/recommendation-metrics.service.ts';
import type { AdminJobResultSummary } from '@moelian/contracts/admin';
import {
  RECOMMENDATION_HEAT_REFRESH_JOB,
  RECOMMENDATION_METRICS_REFRESH_JOB,
  SITE_TIME_ZONE,
} from '@moelian/contracts/common';

export interface RecommendationHeatJobResult extends AdminJobResultSummary {
  computedAt: string;
  allCount: number;
  mangaCount: number;
  novelCount: number;
}

export interface RecommendationMetricsJobResult extends AdminJobResultSummary {
  rangeStart: string;
  rangeEnd: string;
  hoursProcessed: number;
  rowsWritten: number;
}

@Injectable()
export class RecommendationHeatScheduler implements OnModuleInit {
  private heatSpec!: RegisteredScheduledJobSpec<RecommendationHeatJobResult>;
  private metricsSpec!: RegisteredScheduledJobSpec<RecommendationMetricsJobResult>;

  constructor(
    private readonly jobRunner: JobRunnerService,
    private readonly jobRegistry: JobRegistryService,
    private readonly heatService: RecommendationHeatService,
    private readonly metricsService: RecommendationMetricsService,
  ) {}

  onModuleInit(): void {
    this.heatSpec = this.jobRegistry.register({
      name: RECOMMENDATION_HEAT_REFRESH_JOB,
      allowManualTrigger: true,
      run: async (runAt) => {
        const result = await this.heatService.refreshHeatRankings(runAt);
        return {
          computedAt: result.computedAt.toISOString(),
          allCount: result.allCount,
          mangaCount: result.mangaCount,
          novelCount: result.novelCount,
        };
      },
    });

    this.metricsSpec = this.jobRegistry.register({
      name: RECOMMENDATION_METRICS_REFRESH_JOB,
      allowManualTrigger: true,
      run: async (runAt) => {
        const result = await this.metricsService.refreshHourlyMetrics(runAt);
        return {
          rangeStart: result.rangeStart.toISOString(),
          rangeEnd: result.rangeEnd.toISOString(),
          hoursProcessed: result.hoursProcessed,
          rowsWritten: result.rowsWritten,
        };
      },
    });
  }

  @Cron('0 10 * * * *', {
    name: RECOMMENDATION_HEAT_REFRESH_JOB,
    timeZone: SITE_TIME_ZONE,
  })
  handleHeatRefresh(): Promise<JobExecutionResult<RecommendationHeatJobResult>> {
    return this.jobRunner.execute(this.heatSpec, {
      trigger: 'cron',
      runAt: new Date(),
    });
  }

  @Cron('0 15 * * * *', {
    name: RECOMMENDATION_METRICS_REFRESH_JOB,
    timeZone: SITE_TIME_ZONE,
  })
  handleMetricsRefresh(): Promise<JobExecutionResult<RecommendationMetricsJobResult>> {
    return this.jobRunner.execute(this.metricsSpec, {
      trigger: 'cron',
      runAt: new Date(),
    });
  }
}

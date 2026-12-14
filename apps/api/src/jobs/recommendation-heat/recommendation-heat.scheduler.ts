import { Injectable, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { JobRegistryService } from '#infra/scheduler/job-registry.service.ts';
import type { RegisteredScheduledJobSpec } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import type { JobExecutionResult } from '#infra/scheduler/job-runner.service.ts';
import { RecommendationHeatService } from '#modules/recommendations/recommendation-heat.service.ts';
import type { AdminJobResultSummary } from '@moelian/contracts/admin';
import { RECOMMENDATION_HEAT_REFRESH_JOB, SITE_TIME_ZONE } from '@moelian/contracts/common';

export interface RecommendationHeatJobResult extends AdminJobResultSummary {
  computedAt: string;
  allCount: number;
  mangaCount: number;
  novelCount: number;
}

@Injectable()
export class RecommendationHeatScheduler implements OnModuleInit {
  private spec!: RegisteredScheduledJobSpec<RecommendationHeatJobResult>;

  constructor(
    private readonly jobRunner: JobRunnerService,
    private readonly jobRegistry: JobRegistryService,
    private readonly heatService: RecommendationHeatService,
  ) {}

  onModuleInit(): void {
    this.spec = this.jobRegistry.register({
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
  }

  @Cron('0 10 * * * *', {
    name: RECOMMENDATION_HEAT_REFRESH_JOB,
    timeZone: SITE_TIME_ZONE,
  })
  handleHeatRefresh(): Promise<JobExecutionResult<RecommendationHeatJobResult>> {
    return this.jobRunner.execute(this.spec, {
      trigger: 'cron',
      runAt: new Date(),
    });
  }
}

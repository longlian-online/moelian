import { Injectable, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { JobRegistryService } from '#infra/scheduler/job-registry.service.ts';
import type { RegisteredScheduledJobSpec } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import type { JobExecutionResult } from '#infra/scheduler/job-runner.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import type { AdminJobResultSummary } from '@moelian/contracts/admin';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';

export const CLEANUP_EXPIRED_RESOURCES_JOB = 'cleanup.expired_resources';
export const CLEANUP_EXPIRED_SESSIONS_JOB = 'cleanup.expired_sessions';

export interface CleanupCountResult extends AdminJobResultSummary {
  cleanedCount: number;
}

@Injectable()
export class CleanupScheduler implements OnModuleInit {
  private expiredResourcesSpec!: RegisteredScheduledJobSpec<CleanupCountResult>;
  private expiredSessionsSpec!: RegisteredScheduledJobSpec<CleanupCountResult>;

  constructor(
    private readonly jobRunner: JobRunnerService,
    private readonly jobRegistry: JobRegistryService,
    private readonly resourcesService: ResourcesService,
    private readonly sessionsService: SessionsService,
  ) {}

  onModuleInit(): void {
    this.expiredResourcesSpec = this.jobRegistry.register({
      name: CLEANUP_EXPIRED_RESOURCES_JOB,
      allowManualTrigger: true,
      run: async (runAt) => ({
        cleanedCount: await this.resourcesService.cleanExpiredResources(runAt),
      }),
    });
    this.expiredSessionsSpec = this.jobRegistry.register({
      name: CLEANUP_EXPIRED_SESSIONS_JOB,
      allowManualTrigger: true,
      run: async (runAt) => ({
        cleanedCount: await this.sessionsService.cleanExpired(runAt),
      }),
    });
  }

  @Cron('0 0 1 * * *', {
    name: CLEANUP_EXPIRED_RESOURCES_JOB,
    timeZone: SITE_TIME_ZONE,
  })
  handleExpiredResourcesCleanup(): Promise<JobExecutionResult<CleanupCountResult>> {
    return this.jobRunner.execute(this.expiredResourcesSpec, {
      trigger: 'cron',
      runAt: new Date(),
    });
  }

  @Cron('0 5 1 * * *', {
    name: CLEANUP_EXPIRED_SESSIONS_JOB,
    timeZone: SITE_TIME_ZONE,
  })
  handleExpiredSessionsCleanup(): Promise<JobExecutionResult<CleanupCountResult>> {
    return this.jobRunner.execute(this.expiredSessionsSpec, {
      trigger: 'cron',
      runAt: new Date(),
    });
  }
}

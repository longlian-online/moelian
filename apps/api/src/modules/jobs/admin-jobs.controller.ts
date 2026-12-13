import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { AppError } from '#infra/errors/app-error.ts';
import { JobRegistryService } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import { RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { adminContract } from '@moelian/contracts/admin';
import type { AdminJobTriggerOutput } from '@moelian/contracts/admin';

@Controller()
export class AdminJobsController {
  constructor(
    private readonly jobRegistry: JobRegistryService,
    private readonly jobRunner: JobRunnerService,
  ) {}

  @Implement(adminContract.jobs.list)
  list() {
    return implement(adminContract.jobs.list).handler(() => this.jobRegistry.list());
  }

  @Implement(adminContract.jobs.trigger)
  trigger(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminContract.jobs.trigger).handler(
      async ({ input }): Promise<AdminJobTriggerOutput> => {
        const spec = this.jobRegistry.get(input.params.name);
        if (!spec?.allowManualTrigger) {
          throw new AppError('NOT_FOUND', '定时任务不存在或未开放手动触发');
        }

        const runAt = input.body.runAt ? new Date(input.body.runAt) : new Date();
        const execution = await this.jobRunner.execute(spec, {
          trigger: 'manual',
          runAt,
          operatorId: admin.id,
        });

        if (execution.status === 'skipped') {
          return {
            jobName: spec.name,
            runId: execution.runId,
            runAt: execution.runAt.toISOString(),
            status: 'skipped',
            durationMs: execution.durationMs,
            reason: execution.reason,
          };
        }

        if (execution.status === 'completed') {
          return {
            jobName: spec.name,
            runId: execution.runId,
            runAt: execution.runAt.toISOString(),
            status: 'completed',
            durationMs: execution.durationMs,
            result: execution.result,
          };
        }

        throw new Error(`手动触发定时任务返回了预期外状态: ${execution.status}`);
      },
    );
  }
}

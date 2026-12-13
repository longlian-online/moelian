import { Locks, LocksEvents, LocksStorage } from '@nestjs/locks';
import { call } from '@orpc/server';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import {
  DEFAULT_JOB_LOCK_TTL_SEC,
  JobRegistryService,
} from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import { AdminJobsController } from '#modules/jobs/admin-jobs.controller.ts';

const createMockLogger = (): AppLoggerService =>
  ({
    info: vi.fn<(...args: Array<unknown>) => void>(),
    warn: vi.fn<(...args: Array<unknown>) => void>(),
    error: vi.fn<(...args: Array<unknown>) => void>(),
    debug: vi.fn<(...args: Array<unknown>) => void>(),
  }) as unknown as AppLoggerService;

const createLocks = (): Locks => new Locks(new LocksStorage(), new LocksEvents());

describe('AdminJobsController', () => {
  it('返回已注册定时任务清单，并按 allowManualTrigger 校验手动触发与返回判别联合结果', async () => {
    const registry = new JobRegistryService();
    const runOpen = vi
      .fn<(runAt: Date) => Promise<{ cleanedCount: number }>>()
      .mockResolvedValue({ cleanedCount: 4 });
    registry.register({
      name: 'cleanup.open',
      ttlSec: 180,
      allowManualTrigger: true,
      run: runOpen,
    });
    registry.register({
      name: 'cleanup.closed',
      allowManualTrigger: false,
      run: async () => ({ cleanedCount: 0 }),
    });

    const runner = new JobRunnerService(
      { cron: { enabled: false } } as unknown as AppConfigService,
      createLocks(),
      createMockLogger(),
    );
    const controller = new AdminJobsController(registry, runner);

    const list = await call(controller.list(), undefined);
    expect(list).toEqual([
      { name: 'cleanup.closed', ttlSec: DEFAULT_JOB_LOCK_TTL_SEC, allowManualTrigger: false },
      { name: 'cleanup.open', ttlSec: 180, allowManualTrigger: true },
    ]);

    const admin = { id: 7, username: 'admin' };
    const runAtIso = '2026-12-10T01:00:00.000Z';
    const triggered = await call(controller.trigger(admin), {
      params: { name: 'cleanup.open' },
      body: { runAt: runAtIso },
    });
    expect(triggered).toMatchObject({
      jobName: 'cleanup.open',
      runAt: runAtIso,
      status: 'completed',
      result: { cleanedCount: 4 },
    });
    expect(runOpen).toHaveBeenCalledWith(new Date(runAtIso));

    await expect(
      call(controller.trigger(admin), {
        params: { name: 'cleanup.closed' },
        body: {},
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await expect(
      call(controller.trigger(admin), {
        params: { name: 'missing.job' },
        body: {},
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});

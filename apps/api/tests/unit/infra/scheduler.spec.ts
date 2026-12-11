import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { DistributedLockService } from '#infra/lock/distributed-lock.service.ts';
import { InMemoryLockService } from '#infra/lock/in-memory-lock.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import {
  DEFAULT_JOB_LOCK_TTL_SEC,
  JobRegistryService,
} from '#infra/scheduler/job-registry.service.ts';
import type { ScheduledJobSpec } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';

const createMockLogger = () => {
  const info = vi.fn<(...args: Array<unknown>) => void>();
  const warn = vi.fn<(...args: Array<unknown>) => void>();
  const error = vi.fn<(...args: Array<unknown>) => void>();
  return {
    logger: { info, warn, error } as unknown as AppLoggerService,
    info,
    warn,
    error,
  };
};

describe('JobRegistryService & JobRunnerService', () => {
  it('JobRegistryService 支持注册、查表、排序列表与重名 Fail-Fast', () => {
    const registry = new JobRegistryService();
    registry.register({
      name: 'job.b',
      ttlSec: 120,
      allowManualTrigger: true,
      run: async () => undefined,
    });
    registry.register({
      name: 'job.a',
      run: async () => undefined,
    });

    expect(registry.get('job.b')?.ttlSec).toBe(120);
    expect(registry.list()).toEqual([
      { name: 'job.a', ttlSec: DEFAULT_JOB_LOCK_TTL_SEC, allowManualTrigger: false },
      { name: 'job.b', ttlSec: 120, allowManualTrigger: true },
    ]);

    expect(() =>
      registry.register({
        name: 'job.a',
        run: async () => undefined,
      }),
    ).toThrow('重复注册定时任务: job.a');
  });

  it('cron.enabled=false 时跳过 cron 触发，但允许 manual 触发并记录操作人日志', async () => {
    const { logger, info } = createMockLogger();
    const runner = new JobRunnerService(
      { cron: { enabled: false } } as unknown as AppConfigService,
      new InMemoryLockService(),
      logger,
    );
    const run = vi.fn<(runAt: Date) => Promise<{ count: number }>>().mockResolvedValue({
      count: 3,
    });
    const spec: ScheduledJobSpec<{ count: number }> = {
      name: 'demo.job',
      allowManualTrigger: true,
      run,
    };
    const runAt = new Date('2026-12-11T08:00:00.000Z');

    await expect(runner.execute(spec, { trigger: 'cron', runAt })).resolves.toEqual({
      status: 'disabled',
    });
    expect(run).not.toHaveBeenCalled();

    const manualRes = await runner.execute(spec, {
      trigger: 'manual',
      runAt,
      operatorId: 9,
    });
    expect(manualRes).toMatchObject({
      status: 'completed',
      runAt,
      result: { count: 3 },
    });
    expect(run).toHaveBeenCalledWith(runAt);
    expect(info).toHaveBeenCalledWith(
      '开始执行定时任务',
      expect.objectContaining({
        event: 'job.started',
        job_name: 'demo.job',
        trigger: 'manual',
        operator_id: 9,
        run_at: runAt.toISOString(),
      }),
    );
    expect(info).toHaveBeenCalledWith(
      '定时任务执行完成',
      expect.objectContaining({
        event: 'job.completed',
        job_name: 'demo.job',
        operator_id: 9,
        result: { count: 3 },
      }),
    );
  });

  it('多实例并发执行同一任务时仅一个实例抢锁成功，其余实例跳过', async () => {
    const { logger, info } = createMockLogger();
    const sharedLock = new InMemoryLockService();
    const runnerA = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      sharedLock,
      logger,
    );
    const runnerB = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      sharedLock,
      logger,
    );

    let releaseTask!: () => void;
    const blockingTask = new Promise<void>((resolve) => {
      releaseTask = resolve;
    });

    const spec: ScheduledJobSpec<string> = {
      name: 'concurrent.job',
      run: async () => {
        await blockingTask;
        return 'ok';
      },
    };
    const runAt = new Date('2026-12-11T09:00:00.000Z');

    const promiseA = runnerA.execute(spec, { trigger: 'cron', runAt });
    const resB = await runnerB.execute(spec, { trigger: 'cron', runAt });
    expect(resB).toMatchObject({ status: 'skipped', reason: 'locked' });
    expect(info).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ event: 'job.skipped_locked', job_name: 'concurrent.job' }),
    );

    releaseTask();
    const resA = await promiseA;
    expect(resA).toMatchObject({ status: 'completed', result: 'ok' });
  });

  it('抢锁异常按 Fail-Closed 跳过；manual 业务异常向上抛出，cron 吞错返回 failed', async () => {
    const { logger, error } = createMockLogger();
    const failingLock = {
      tryAcquire: vi.fn<() => Promise<null>>().mockRejectedValue(new Error('redis down')),
      release: vi.fn<() => Promise<boolean>>(),
    } as unknown as DistributedLockService;
    const runnerWithBadLock = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      failingLock,
      logger,
    );
    const spec: ScheduledJobSpec<void> = {
      name: 'fail.job',
      run: async () => {
        throw new Error('biz boom');
      },
    };
    const runAt = new Date('2026-12-11T10:00:00.000Z');

    const lockErrRes = await runnerWithBadLock.execute(spec, { trigger: 'cron', runAt });
    expect(lockErrRes).toMatchObject({ status: 'skipped', reason: 'lock_error' });
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ event: 'job.lock_error', job_name: 'fail.job' }),
    );

    const runner = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      new InMemoryLockService(),
      logger,
    );
    await expect(runner.execute(spec, { trigger: 'cron', runAt })).resolves.toMatchObject({
      status: 'failed',
    });
    await expect(runner.execute(spec, { trigger: 'manual', runAt })).rejects.toThrow('biz boom');
  });

  it('停机钩子等待运行中任务完成并拒绝新任务进入', async () => {
    const { logger } = createMockLogger();
    const runner = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      new InMemoryLockService(),
      logger,
    );
    let finished = false;
    let finishTask!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishTask = () => {
        finished = true;
        resolve();
      };
    });
    const spec: ScheduledJobSpec<void> = {
      name: 'graceful.job',
      run: () => pending,
    };
    const runAt = new Date('2026-12-11T11:00:00.000Z');

    const running = runner.execute(spec, { trigger: 'cron', runAt });
    const shutdown = runner.beforeApplicationShutdown();

    // 停机期间新触发直接跳过
    await expect(runner.execute(spec, { trigger: 'manual', runAt })).resolves.toMatchObject({
      status: 'skipped',
      reason: 'shutting_down',
    });

    expect(finished).toBe(false);
    finishTask();
    await shutdown;
    await running;
    expect(finished).toBe(true);
  });
});

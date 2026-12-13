import { Locks, LocksEvents, LocksStorage } from '@nestjs/locks';
import type { LockStore } from '@nestjs/locks';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import {
  DEFAULT_JOB_LOCK_TTL_SEC,
  JobRegistryService,
} from '#infra/scheduler/job-registry.service.ts';
import type { RegisteredScheduledJobSpec } from '#infra/scheduler/job-registry.service.ts';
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

const createLocks = (store?: LockStore): Locks => {
  const storage = new LocksStorage();
  if (store) {
    storage.registerSource(store);
  }
  return new Locks(storage, new LocksEvents());
};

describe('JobRegistryService & JobRunnerService', () => {
  it('JobRegistryService 支持注册、默认值一次归一化、排序列表与非法输入校验', () => {
    const registry = new JobRegistryService();
    const specB = registry.register({
      name: 'job.b',
      ttlSec: 120,
      allowManualTrigger: true,
      run: async () => ({ count: 1 }),
    });
    const specA = registry.register({
      name: 'job.a',
      run: async () => ({ count: 0 }),
    });

    expect(specA.ttlSec).toBe(DEFAULT_JOB_LOCK_TTL_SEC);
    expect(specA.allowManualTrigger).toBe(false);
    expect(specB.ttlSec).toBe(120);
    expect(registry.get('job.b')?.ttlSec).toBe(120);
    expect(registry.list()).toEqual([
      { name: 'job.a', ttlSec: DEFAULT_JOB_LOCK_TTL_SEC, allowManualTrigger: false },
      { name: 'job.b', ttlSec: 120, allowManualTrigger: true },
    ]);

    expect(() =>
      registry.register({
        name: 'job.a',
        run: async () => ({ count: 0 }),
      }),
    ).toThrow('重复注册定时任务: job.a');

    expect(() =>
      registry.register({
        name: 'job.bad-ttl',
        ttlSec: 0,
        run: async () => ({ count: 0 }),
      }),
    ).toThrow(RangeError);
  });

  it('cron.enabled=false 时跳过 cron 触发，但允许 manual 触发并记录操作人日志与 lock_fence', async () => {
    const { logger, info } = createMockLogger();
    const registry = new JobRegistryService();
    const runner = new JobRunnerService(
      { cron: { enabled: false } } as unknown as AppConfigService,
      createLocks(),
      logger,
    );
    const run = vi.fn<(runAt: Date) => Promise<{ count: number }>>().mockResolvedValue({
      count: 3,
    });
    const spec = registry.register({
      name: 'demo.job',
      allowManualTrigger: true,
      run,
    });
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
        lock_fence: 1,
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

  it('多实例共享锁并发执行同一任务时仅一个实例抢锁成功，其余跳过且保留完整审计字段', async () => {
    const { logger, info } = createMockLogger();
    const sharedStorage = new LocksStorage();
    const sharedStore = sharedStorage.source;
    const runnerA = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      createLocks(sharedStore),
      logger,
    );
    const runnerB = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      createLocks(sharedStore),
      logger,
    );

    const { promise: blockingTask, resolve: releaseTask } = Promise.withResolvers<void>();
    const registry = new JobRegistryService();
    const spec: RegisteredScheduledJobSpec<{ state: string }> = registry.register({
      name: 'concurrent.job',
      run: async () => {
        await blockingTask;
        return { state: 'ok' };
      },
    });
    const runAt = new Date('2026-12-11T09:00:00.000Z');

    const promiseA = runnerA.execute(spec, { trigger: 'cron', runAt });
    const resB = await runnerB.execute(spec, { trigger: 'manual', runAt, operatorId: 42 });
    expect(resB).toMatchObject({ status: 'skipped', reason: 'locked' });
    expect(info).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        event: 'job.skipped_locked',
        job_name: 'concurrent.job',
        trigger: 'manual',
        operator_id: 42,
        run_at: runAt.toISOString(),
      }),
    );

    releaseTask();
    const resA = await promiseA;
    expect(resA).toMatchObject({ status: 'completed', result: { state: 'ok' } });
  });

  it('抢锁异常按 Fail-Closed 跳过并带审计字段；manual 业务异常向上抛出，cron 吞错返回 failed', async () => {
    const { logger, error } = createMockLogger();
    const failingStore: LockStore = {
      acquire: vi.fn<LockStore['acquire']>().mockRejectedValue(new Error('redis down')),
      renew: vi.fn<LockStore['renew']>().mockResolvedValue(false),
      release: vi.fn<LockStore['release']>().mockResolvedValue(false),
    };
    const runnerWithBadLock = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      createLocks(failingStore),
      logger,
    );
    const registry = new JobRegistryService();
    const spec = registry.register({
      name: 'fail.job',
      run: async () => {
        throw new Error('biz boom');
      },
    });
    const runAt = new Date('2026-12-11T10:00:00.000Z');

    const lockErrRes = await runnerWithBadLock.execute(spec, {
      trigger: 'manual',
      runAt,
      operatorId: 11,
    });
    expect(lockErrRes).toMatchObject({ status: 'skipped', reason: 'lock_error' });
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        event: 'job.lock_error',
        job_name: 'fail.job',
        operator_id: 11,
        run_at: runAt.toISOString(),
      }),
    );

    const runner = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      createLocks(),
      logger,
    );
    await expect(runner.execute(spec, { trigger: 'cron', runAt })).resolves.toMatchObject({
      status: 'failed',
    });
    expect(error).toHaveBeenCalledWith(
      '定时任务执行失败',
      expect.objectContaining({
        event: 'job.failed',
        job_name: 'fail.job',
        lock_fence: 1,
      }),
    );
    await expect(runner.execute(spec, { trigger: 'manual', runAt })).rejects.toThrow('biz boom');
  });

  it('onModuleDestroy 停机钩子等待运行中任务完成并拒绝新任务进入（带审计字段）', async () => {
    const { logger, info } = createMockLogger();
    const runner = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      createLocks(),
      logger,
    );
    let finished = false;
    const { promise: pending, resolve: resolveTask } = Promise.withResolvers<void>();
    const registry = new JobRegistryService();
    const spec = registry.register({
      name: 'graceful.job',
      run: async () => {
        await pending;
        return { done: true };
      },
    });
    const runAt = new Date('2026-12-11T11:00:00.000Z');

    const running = runner.execute(spec, { trigger: 'cron', runAt });
    const shutdown = runner.onModuleDestroy();

    await expect(
      runner.execute(spec, { trigger: 'manual', runAt, operatorId: 88 }),
    ).resolves.toMatchObject({
      status: 'skipped',
      reason: 'shutting_down',
    });
    expect(info).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        event: 'job.skipped_shutting_down',
        job_name: 'graceful.job',
        operator_id: 88,
        run_at: runAt.toISOString(),
      }),
    );

    expect(finished).toBe(false);
    finished = true;
    resolveTask();
    await shutdown;
    await expect(running).resolves.toMatchObject({ status: 'completed', result: { done: true } });
    expect(finished).toBe(true);
  });
});

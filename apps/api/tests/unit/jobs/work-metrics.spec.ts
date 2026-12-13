import { randomUUID } from 'node:crypto';

import { Reflector } from '@nestjs/core';
import { Locks, LocksEvents, LocksStorage } from '@nestjs/locks';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { JobRegistryService } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import {
  WORK_METRICS_HOURLY_JOB,
  WorkMetricsScheduler,
} from '#jobs/work-metrics/work-metrics.scheduler.ts';
import { AnalyticsMetricsService } from '#modules/analytics/analytics-metrics.service.ts';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';

import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const createMockLogger = (): AppLoggerService =>
  ({
    info: vi.fn<(...args: Array<unknown>) => void>(),
    warn: vi.fn<(...args: Array<unknown>) => void>(),
    error: vi.fn<(...args: Array<unknown>) => void>(),
    debug: vi.fn<(...args: Array<unknown>) => void>(),
  }) as unknown as AppLoggerService;

const createLocks = (): Locks => new Locks(new LocksStorage(), new LocksEvents());

describe('WorkMetricsScheduler & AnalyticsMetricsService', () => {
  let testDb: PgliteTestDb;
  let metricsService: AnalyticsMetricsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    metricsService = new AnalyticsMetricsService(testDb.db);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('Cron 元数据固定每小时 :05 并绑定 SITE_TIME_ZONE，cron.enabled=false 时跳过', async () => {
    const handler: unknown = Object.getOwnPropertyDescriptor(
      WorkMetricsScheduler.prototype,
      'handleHourlyMetrics',
    )?.value;
    expect(handler).toBeTypeOf('function');
    if (typeof handler !== 'function') return;

    const cronOptions = new Reflector().get<{
      name?: string;
      timeZone?: string;
      cronTime?: string;
    }>('SCHEDULE_CRON_OPTIONS', handler);
    expect(cronOptions).toEqual({
      name: WORK_METRICS_HOURLY_JOB,
      timeZone: SITE_TIME_ZONE,
      cronTime: '0 5 * * * *',
    });

    const spy = vi.spyOn(metricsService, 'refreshHourlyMetrics');
    const runner = new JobRunnerService(
      { cron: { enabled: false } } as unknown as AppConfigService,
      createLocks(),
      createMockLogger(),
    );
    const disabledScheduler = new WorkMetricsScheduler(
      runner,
      new JobRegistryService(),
      metricsService,
    );
    disabledScheduler.onModuleInit();
    await expect(disabledScheduler.handleHourlyMetrics()).resolves.toEqual({
      status: 'disabled',
    });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('refreshHourlyMetrics 单事务幂等重算 runAt 前一整点小时热度并隔离跨小时事件', async () => {
    const runAt = new Date('2026-12-01T06:05:00.000Z');
    const targetHour = new Date('2026-12-01T05:00:00.000Z');
    await testDb.db.analyticsEvent.createMany({
      data: [
        {
          event_id: randomUUID(),
          event_type: 'work_detail_view',
          work_id: 10,
          received_at: new Date('2026-12-01T05:10:00.000Z'),
        },
        {
          event_id: randomUUID(),
          event_type: 'chapter_view',
          work_id: 10,
          chapter_id: 101,
          received_at: new Date('2026-12-01T05:20:00.000Z'),
        },
        {
          event_id: randomUUID(),
          event_type: 'chapter_complete',
          work_id: 10,
          chapter_id: 101,
          received_at: new Date('2026-12-01T05:25:00.000Z'),
        },
        {
          event_id: randomUUID(),
          event_type: 'work_detail_view',
          work_id: 10,
          received_at: new Date('2026-12-01T06:00:00.000Z'),
        },
      ],
    });

    const first = await metricsService.refreshHourlyMetrics(runAt);
    expect(first).toEqual({ statHour: targetHour, workCount: 1 });
    expect(
      await testDb.db.workHourlyMetric.findUnique({
        where: { stat_hour_work_id: { stat_hour: targetHour, work_id: 10 } },
      }),
    ).toMatchObject({
      detail_views: 1n,
      chapter_views: 1n,
      chapter_completions: 1n,
    });

    // 同 runAt 连续调用两次结果完全一致
    const repeat = await metricsService.refreshHourlyMetrics(runAt);
    expect(repeat).toEqual(first);

    // 追加事件后重跑同一 runAt 幂等覆盖
    await testDb.db.analyticsEvent.create({
      data: {
        event_id: randomUUID(),
        event_type: 'work_detail_view',
        work_id: 10,
        received_at: new Date('2026-12-01T05:45:00.000Z'),
      },
    });
    const second = await metricsService.refreshHourlyMetrics(runAt);
    expect(second.workCount).toBe(1);
    expect(
      await testDb.db.workHourlyMetric.findUnique({
        where: { stat_hour_work_id: { stat_hour: targetHour, work_id: 10 } },
      }),
    ).toMatchObject({
      detail_views: 2n,
      chapter_views: 1n,
      chapter_completions: 1n,
    });

    // 清空该小时事件后重跑应幂等清空过期汇总行
    await testDb.db.analyticsEvent.deleteMany();
    const cleared = await metricsService.refreshHourlyMetrics(runAt);
    expect(cleared).toEqual({ statHour: targetHour, workCount: 0 });
    expect(await testDb.db.workHourlyMetric.count({ where: { stat_hour: targetHour } })).toBe(0);
  });

  it('handleHourlyMetrics 委托 JobRunnerService 执行并在异常时记录 job.failed 不崩溃', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-01T08:05:00.000Z'));
      const errorMock = vi.fn<(...args: Array<unknown>) => void>();
      const logger = {
        info: vi.fn<(...args: Array<unknown>) => void>(),
        warn: vi.fn<(...args: Array<unknown>) => void>(),
        error: errorMock,
        debug: vi.fn<(...args: Array<unknown>) => void>(),
      } as unknown as AppLoggerService;
      const registry = new JobRegistryService();
      const runner = new JobRunnerService(
        { cron: { enabled: true } } as unknown as AppConfigService,
        createLocks(),
        logger,
      );
      const scheduler = new WorkMetricsScheduler(runner, registry, metricsService);
      scheduler.onModuleInit();

      expect(registry.get(WORK_METRICS_HOURLY_JOB)?.allowManualTrigger).toBe(true);

      const res = await scheduler.handleHourlyMetrics();
      expect(res).toMatchObject({
        status: 'completed',
        result: {
          statHour: '2026-12-01T07:00:00.000Z',
          workCount: 0,
        },
      });

      const boom = new Error('db timeout');
      const spy = vi.spyOn(metricsService, 'refreshHourlyMetrics').mockRejectedValueOnce(boom);
      await expect(scheduler.handleHourlyMetrics()).resolves.toMatchObject({ status: 'failed' });
      expect(errorMock).toHaveBeenCalledWith(
        '定时任务执行失败',
        expect.objectContaining({
          event: 'job.failed',
          job_name: WORK_METRICS_HOURLY_JOB,
          error: boom,
        }),
      );
      spy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});

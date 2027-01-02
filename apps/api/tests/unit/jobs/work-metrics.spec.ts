import { randomUUID } from 'node:crypto';

import { Reflector } from '@nestjs/core';
import { Locks, LocksEvents, LocksStorage } from '@nestjs/locks';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { JobRegistryService } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import {
  WORK_METRICS_DAILY_JOB,
  WORK_METRICS_HOURLY_JOB,
  WORK_METRICS_WEEKLY_JOB,
  WorkMetricsScheduler,
} from '#jobs/work-metrics/work-metrics.scheduler.ts';
import { AnalyticsMetricsService } from '#modules/analytics/analytics-metrics.service.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';
import { all, staticDb } from '@moelian/db';

import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

const ANALYTICS_GRANULARITY = staticDb.nativeEnums.public.AnalyticsGranularity.members;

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
    metricsService = new AnalyticsMetricsService(testDb.db, new AnalyticsRepository(testDb.db));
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
    await testDb.db.orm.public.AnalyticsEvent.createAndCount([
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
    ]);

    const first = await metricsService.refreshHourlyMetrics(runAt);
    expect(first).toEqual({ statHour: targetHour, workCount: 1 });
    expect(
      await testDb.db.orm.public.WorkHourlyMetric.where({
        stat_hour: targetHour,
        work_id: 10,
      }).first(),
    ).toMatchObject({
      detail_views: 1n,
      chapter_views: 1n,
      chapter_completions: 1n,
    });

    // 同 runAt 连续调用两次结果完全一致
    const repeat = await metricsService.refreshHourlyMetrics(runAt);
    expect(repeat).toEqual(first);

    // 追加事件后重跑同一 runAt 幂等覆盖
    await testDb.db.orm.public.AnalyticsEvent.create({
      event_id: randomUUID(),
      event_type: 'work_detail_view',
      work_id: 10,
      received_at: new Date('2026-12-01T05:45:00.000Z'),
    });
    const second = await metricsService.refreshHourlyMetrics(runAt);
    expect(second.workCount).toBe(1);
    expect(
      await testDb.db.orm.public.WorkHourlyMetric.where({
        stat_hour: targetHour,
        work_id: 10,
      }).first(),
    ).toMatchObject({
      detail_views: 2n,
      chapter_views: 1n,
      chapter_completions: 1n,
    });

    // 清空该小时事件后重跑应幂等清空过期汇总行
    await testDb.db.orm.public.AnalyticsEvent.where(all()).deleteAndCount();
    const cleared = await metricsService.refreshHourlyMetrics(runAt);
    expect(cleared).toEqual({ statHour: targetHour, workCount: 0 });
    expect(
      (
        await testDb.db.orm.public.WorkHourlyMetric.where({ stat_hour: targetHour }).aggregate(
          (a) => ({ count: a.count() }),
        )
      ).count,
    ).toBe(0);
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

  it('日聚合与周聚合定时元数据就位，支持自动补齐下层分桶、同 runAt 强幂等及跨周延迟完读级联修补', async () => {
    const reflector = new Reflector();
    const dailyHandler: unknown = Object.getOwnPropertyDescriptor(
      WorkMetricsScheduler.prototype,
      'handleDailyMetrics',
    )?.value;
    const weeklyHandler: unknown = Object.getOwnPropertyDescriptor(
      WorkMetricsScheduler.prototype,
      'handleWeeklyMetrics',
    )?.value;
    expect(dailyHandler).toBeTypeOf('function');
    expect(weeklyHandler).toBeTypeOf('function');
    if (typeof dailyHandler !== 'function' || typeof weeklyHandler !== 'function') return;

    expect(reflector.get('SCHEDULE_CRON_OPTIONS', dailyHandler)).toEqual({
      name: WORK_METRICS_DAILY_JOB,
      timeZone: SITE_TIME_ZONE,
      cronTime: '0 10 0 * * *',
    });
    expect(reflector.get('SCHEDULE_CRON_OPTIONS', weeklyHandler)).toEqual({
      name: WORK_METRICS_WEEKLY_JOB,
      timeZone: SITE_TIME_ZONE,
      cronTime: '0 15 0 * * 1',
    });

    const attemptId = randomUUID();
    const sessionId = randomUUID();

    // 周日 23:50 北京时间（2026-12-06T15:50Z）开始阅读并产生搜索，先跑两次小时聚合（含漏跑一小时自动追平）
    await testDb.db.orm.public.AnalyticsEvent.createAndCount([
      {
        event_id: randomUUID(),
        event_type: 'work_detail_view',
        work_id: 20,
        received_at: new Date('2026-12-06T13:20:00.000Z'),
      },
      {
        event_id: randomUUID(),
        event_type: 'chapter_view',
        work_id: 20,
        chapter_id: 201,
        reading_attempt_id: attemptId,
        reading_session_id: sessionId,
        received_at: new Date('2026-12-06T15:50:00.000Z'),
      },
      {
        event_id: randomUUID(),
        event_type: 'moelian.search_submit',
        received_at: new Date('2026-12-06T15:30:00.000Z'),
        properties: { keyword: 'Starlight' },
      },
    ]);

    // 跳过 14:05 与 15:05，直接运行 16:05 小时聚合：水位连续追平 13:00Z..16:00Z
    await metricsService.refreshHourlyMetrics(new Date('2026-12-06T16:05:00.000Z'));
    expect(
      (
        await testDb.db.orm.public.AnalyticsWorkMetric.where({
          granularity: ANALYTICS_GRANULARITY.Hour,
        }).aggregate((a) => ({ count: a.count() }))
      ).count,
    ).toBe(2);
    expect(
      (
        await testDb.db.orm.public.AnalyticsKeywordMetric.where({
          granularity: ANALYTICS_GRANULARITY.Hour,
        }).aggregate((a) => ({ count: a.count() }))
      ).count,
    ).toBe(1);

    // 周一 00:10 / 00:15 北京时间触发日聚合与周聚合：由 Hour 上卷落 Day 并保留全部历史 Hour 行
    const dailyRunAt = new Date('2026-12-06T16:10:00.000Z');
    const dailyFirst = await metricsService.refreshDailyMetrics(dailyRunAt);
    expect(dailyFirst).toMatchObject({ statDate: '2026-12-06', workCount: 1 });
    expect(await metricsService.refreshDailyMetrics(dailyRunAt)).toEqual(dailyFirst);
    expect(
      (
        await testDb.db.orm.public.AnalyticsWorkMetric.where({
          granularity: ANALYTICS_GRANULARITY.Hour,
        }).aggregate((a) => ({ count: a.count() }))
      ).count,
    ).toBe(2);
    expect(
      (
        await testDb.db.orm.public.AnalyticsKeywordMetric.where({
          granularity: ANALYTICS_GRANULARITY.Hour,
        }).aggregate((a) => ({ count: a.count() }))
      ).count,
    ).toBe(1);
    expect(
      (
        await testDb.db.orm.public.WorkHourlyMetric.where({ work_id: 20 }).aggregate((a) => ({
          count: a.count(),
        }))
      ).count,
    ).toBe(2);

    const weeklyRunAt = new Date('2026-12-06T16:15:00.000Z');
    const weeklyFirst = await metricsService.refreshWeeklyMetrics(weeklyRunAt);
    expect(weeklyFirst).toMatchObject({ statWeekDate: '2026-11-30', workCount: 1 });
    expect(await metricsService.refreshWeeklyMetrics(weeklyRunAt)).toEqual(weeklyFirst);

    const beforeLateComplete = await testDb.db.orm.public.AnalyticsWorkMetric.where({
      granularity: ANALYTICS_GRANULARITY.Week,
      bucket_start: new Date('2026-11-29T16:00:00.000Z'),
      work_id: 20,
      chapter_id: 201,
    }).firstOrThrow();
    expect(beforeLateComplete).toMatchObject({
      reading_attempts: 1n,
      completed_attempts: 0n,
    });

    // 周一 00:25 北京时间（2026-12-06T16:25Z）读者读完章节，01:05 小时聚合同步修补周日 Hour、Day 与上周 Week
    await testDb.db.orm.public.AnalyticsEvent.create({
      event_id: randomUUID(),
      event_type: 'chapter_complete',
      work_id: 20,
      chapter_id: 201,
      reading_attempt_id: attemptId,
      reading_session_id: sessionId,
      received_at: new Date('2026-12-06T16:25:00.000Z'),
    });
    await metricsService.refreshHourlyMetrics(new Date('2026-12-06T17:05:00.000Z'));

    const repairedHour = await testDb.db.orm.public.AnalyticsWorkMetric.where({
      granularity: ANALYTICS_GRANULARITY.Hour,
      bucket_start: new Date('2026-12-06T15:00:00.000Z'),
      work_id: 20,
      chapter_id: 201,
    }).firstOrThrow();
    expect(repairedHour).toMatchObject({
      reading_attempts: 1n,
      completed_attempts: 1n,
    });

    const repairedDay = await testDb.db.orm.public.AnalyticsWorkMetric.where({
      granularity: ANALYTICS_GRANULARITY.Day,
      bucket_start: new Date('2026-12-05T16:00:00.000Z'),
      work_id: 20,
      chapter_id: 201,
    }).firstOrThrow();
    expect(repairedDay).toMatchObject({
      reading_attempts: 1n,
      completed_attempts: 1n,
    });

    const afterLateComplete = await testDb.db.orm.public.AnalyticsWorkMetric.where({
      granularity: ANALYTICS_GRANULARITY.Week,
      bucket_start: new Date('2026-11-29T16:00:00.000Z'),
      work_id: 20,
      chapter_id: 201,
    }).firstOrThrow();
    expect(afterLateComplete).toMatchObject({
      reading_attempts: 1n,
      completed_attempts: 1n,
    });
  });
});

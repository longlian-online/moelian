import { randomUUID } from 'node:crypto';

import { Reflector } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { WorkMetricsScheduler } from '#jobs/work-metrics/work-metrics.scheduler.ts';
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
      readonly name?: string;
      readonly timeZone?: string;
      readonly cronTime?: string;
    }>('SCHEDULE_CRON_OPTIONS', handler);
    expect(cronOptions).toEqual({
      name: 'moelian-work-hourly-metrics',
      timeZone: SITE_TIME_ZONE,
      cronTime: '0 5 * * * *',
    });

    const spy = vi.spyOn(metricsService, 'refreshHourlyMetrics');
    const disabledScheduler = new WorkMetricsScheduler(
      { cron: { enabled: false } } as unknown as AppConfigService,
      metricsService,
      createMockLogger(),
    );
    await expect(disabledScheduler.handleHourlyMetrics()).resolves.toBeNull();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('refreshHourlyMetrics 单事务幂等重算指定整点小时热度并隔离跨小时事件', async () => {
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

    const scheduler = new WorkMetricsScheduler(
      { cron: { enabled: true } } as unknown as AppConfigService,
      metricsService,
      createMockLogger(),
    );

    const first = await scheduler.runRefresh(targetHour);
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

    // 追加事件后重跑同一小时幂等覆盖
    await testDb.db.analyticsEvent.create({
      data: {
        event_id: randomUUID(),
        event_type: 'work_detail_view',
        work_id: 10,
        received_at: new Date('2026-12-01T05:45:00.000Z'),
      },
    });
    const second = await scheduler.runRefresh(targetHour);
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
    const cleared = await scheduler.runRefresh(targetHour);
    expect(cleared).toEqual({ statHour: targetHour, workCount: 0 });
    expect(await testDb.db.workHourlyMetric.count({ where: { stat_hour: targetHour } })).toBe(0);
  });

  it('handleHourlyMetrics 启用时默认计算上一整点小时，并在异常时记录 work_metrics.run.failed 不崩溃', async () => {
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
      const scheduler = new WorkMetricsScheduler(
        { cron: { enabled: true } } as unknown as AppConfigService,
        metricsService,
        logger,
      );

      const res = await scheduler.handleHourlyMetrics();
      expect(res).toEqual({
        statHour: new Date('2026-12-01T07:00:00.000Z'),
        workCount: 0,
      });

      const boom = new Error('db transient error');
      const spy = vi.spyOn(metricsService, 'refreshHourlyMetrics').mockRejectedValueOnce(boom);
      await expect(scheduler.handleHourlyMetrics()).resolves.toBeNull();
      expect(errorMock).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          event: 'work_metrics.run.failed',
          error: boom,
        }),
      );
      spy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});

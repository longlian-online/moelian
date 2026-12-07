import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { CleanupScheduler } from '#jobs/cleanup/cleanup.scheduler.ts';
import type { ResourcesService } from '#modules/resources/resources.service.ts';
import type { SessionsService } from '#modules/sessions/sessions.service.ts';
import type { StagingUnitsService } from '#modules/uploads/staging-units.service.ts';
import type { UploadsService } from '#modules/uploads/uploads.service.ts';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';

const createMockLogger = (): AppLoggerService =>
  ({
    info: vi.fn<(...args: Array<unknown>) => void>(),
    warn: vi.fn<(...args: Array<unknown>) => void>(),
    error: vi.fn<(...args: Array<unknown>) => void>(),
    debug: vi.fn<(...args: Array<unknown>) => void>(),
  }) as unknown as AppLoggerService;

describe('CleanupScheduler 定时清理调度', () => {
  it('Cron 元数据绑定站点时区真源 SITE_TIME_ZONE', () => {
    const handler: unknown = Object.getOwnPropertyDescriptor(
      CleanupScheduler.prototype,
      'handleDailyCleanup',
    )?.value;
    expect(handler).toBeTypeOf('function');
    if (typeof handler !== 'function') return;

    const cronOptions = new Reflector().get<{
      readonly name?: string;
      readonly timeZone?: string;
      readonly cronTime?: string;
    }>('SCHEDULE_CRON_OPTIONS', handler);
    expect(cronOptions).toEqual({
      name: 'moelian-daily-cleanup',
      timeZone: SITE_TIME_ZONE,
      cronTime: '0 0 1 * * *',
    });
  });

  it('cron.enabled 为 false 时跳过定时触发', async () => {
    const cleanExpiredUploads = vi.fn<() => Promise<number>>().mockResolvedValue(1);
    const cleanExpiredStagingUnits = vi.fn<() => Promise<number>>().mockResolvedValue(5);
    const cleanExpiredResources = vi.fn<() => Promise<number>>().mockResolvedValue(2);
    const cleanExpired = vi.fn<() => Promise<number>>().mockResolvedValue(3);

    const scheduler = new CleanupScheduler(
      { cron: { enabled: false } } as unknown as AppConfigService,
      { cleanExpiredUploads } as unknown as UploadsService,
      { cleanExpiredStagingUnits } as unknown as StagingUnitsService,
      { cleanExpiredResources } as unknown as ResourcesService,
      { cleanExpired } as unknown as SessionsService,
      createMockLogger(),
    );

    const result = await scheduler.handleDailyCleanup();
    expect(result).toBeNull();
    expect(cleanExpiredUploads).not.toHaveBeenCalled();
    expect(cleanExpiredStagingUnits).not.toHaveBeenCalled();
    expect(cleanExpiredResources).not.toHaveBeenCalled();
    expect(cleanExpired).not.toHaveBeenCalled();
  });

  it('cron.enabled 为 true 时严格串行执行四项清理，并隔离单步异常', async () => {
    const order: Array<string> = [];
    const cleanExpiredUploads = vi.fn<() => Promise<number>>().mockImplementation(async () => {
      order.push('uploads');
      throw new Error('uploads cleanup boom');
    });
    const cleanExpiredStagingUnits = vi.fn<() => Promise<number>>().mockImplementation(async () => {
      order.push('stagingUnits');
      return 6;
    });
    const cleanExpiredResources = vi.fn<() => Promise<number>>().mockImplementation(async () => {
      order.push('resources');
      return 4;
    });
    const cleanExpired = vi.fn<() => Promise<number>>().mockImplementation(async () => {
      order.push('sessions');
      return 7;
    });
    const warn = vi.fn<(...args: Array<unknown>) => void>();
    const logger = {
      info: vi.fn<(...args: Array<unknown>) => void>(),
      warn,
      error: vi.fn<(...args: Array<unknown>) => void>(),
      debug: vi.fn<(...args: Array<unknown>) => void>(),
    } as unknown as AppLoggerService;

    const scheduler = new CleanupScheduler(
      { cron: { enabled: true } } as unknown as AppConfigService,
      { cleanExpiredUploads } as unknown as UploadsService,
      { cleanExpiredStagingUnits } as unknown as StagingUnitsService,
      { cleanExpiredResources } as unknown as ResourcesService,
      { cleanExpired } as unknown as SessionsService,
      logger,
    );

    const result = await scheduler.handleDailyCleanup();
    expect(order).toEqual(['uploads', 'stagingUnits', 'resources', 'sessions']);
    expect(result).toEqual({
      uploadsCleaned: 0,
      stagingUnitsCleaned: 6,
      resourcesCleaned: 4,
      sessionsCleaned: 7,
      failures: ['uploads'],
    });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

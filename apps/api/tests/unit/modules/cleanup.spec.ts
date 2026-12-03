import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

import { SITE_TIME_ZONE } from '@moelian/contracts/common';

import { CleanupScheduler } from '../../../src/infra/cleanup/cleanup.scheduler.ts';
import type { AppConfigService } from '../../../src/infra/config/app-config.module.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import type { AuthService } from '../../../src/modules/auth/auth.service.ts';
import type { ResourcesService } from '../../../src/modules/resources/resources.service.ts';
import type { UploadsService } from '../../../src/modules/uploads/uploads.service.ts';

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

  it('cronEnabled 为 false 时跳过定时触发', async () => {
    const cleanExpiredUploads = vi.fn<() => Promise<number>>().mockResolvedValue(1);
    const cleanExpiredResources = vi.fn<() => Promise<number>>().mockResolvedValue(2);
    const cleanExpiredRefreshSessions = vi.fn<() => Promise<number>>().mockResolvedValue(3);

    const scheduler = new CleanupScheduler(
      { cleanup: { cronEnabled: false } } as unknown as AppConfigService,
      { cleanExpiredUploads } as unknown as UploadsService,
      { cleanExpiredResources } as unknown as ResourcesService,
      { cleanExpiredRefreshSessions } as unknown as AuthService,
      createMockLogger(),
    );

    const result = await scheduler.handleDailyCleanup();
    expect(result).toBeNull();
    expect(cleanExpiredUploads).not.toHaveBeenCalled();
    expect(cleanExpiredResources).not.toHaveBeenCalled();
    expect(cleanExpiredRefreshSessions).not.toHaveBeenCalled();
  });

  it('cronEnabled 为 true 时严格串行执行三项清理，并隔离单步异常', async () => {
    const order: Array<string> = [];
    const cleanExpiredUploads = vi.fn<() => Promise<number>>().mockImplementation(async () => {
      order.push('uploads');
      throw new Error('uploads cleanup boom');
    });
    const cleanExpiredResources = vi.fn<() => Promise<number>>().mockImplementation(async () => {
      order.push('resources');
      return 4;
    });
    const cleanExpiredRefreshSessions = vi
      .fn<() => Promise<number>>()
      .mockImplementation(async () => {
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
      { cleanup: { cronEnabled: true } } as unknown as AppConfigService,
      { cleanExpiredUploads } as unknown as UploadsService,
      { cleanExpiredResources } as unknown as ResourcesService,
      { cleanExpiredRefreshSessions } as unknown as AuthService,
      logger,
    );

    const result = await scheduler.handleDailyCleanup();
    expect(order).toEqual(['uploads', 'resources', 'sessions']);
    expect(result).toEqual({
      uploadsCleaned: 0,
      resourcesCleaned: 4,
      sessionsCleaned: 7,
      failures: ['uploads'],
    });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

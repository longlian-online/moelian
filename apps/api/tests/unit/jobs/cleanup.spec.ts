import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { CleanupScheduler } from '#jobs/cleanup/cleanup.scheduler.ts';
import type { ReaderCodesService } from '#modules/readers/reader-codes.service.ts';
import type { ReaderSessionsService } from '#modules/readers/reader-sessions.service.ts';
import type { ResourcesService } from '#modules/resources/resources.service.ts';
import type { SessionsService } from '#modules/sessions/sessions.service.ts';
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
      name?: string;
      timeZone?: string;
      cronTime?: string;
    }>('SCHEDULE_CRON_OPTIONS', handler);
    expect(cronOptions).toEqual({
      name: 'moelian-daily-cleanup',
      timeZone: SITE_TIME_ZONE,
      cronTime: '0 0 1 * * *',
    });
  });

  it('cron.enabled 为 false 时跳过定时触发', async () => {
    const cleanExpiredResources = vi.fn<() => Promise<number>>().mockResolvedValue(2);
    const cleanExpired = vi.fn<() => Promise<number>>().mockResolvedValue(3);
    const cleanReaderSessions = vi.fn<() => Promise<number>>().mockResolvedValue(4);
    const cleanReaderCodes = vi.fn<() => Promise<number>>().mockResolvedValue(5);

    const scheduler = new CleanupScheduler(
      { cron: { enabled: false } } as unknown as AppConfigService,
      { cleanExpiredResources } as unknown as ResourcesService,
      { cleanExpired } as unknown as SessionsService,
      { cleanExpired: cleanReaderSessions } as unknown as ReaderSessionsService,
      { cleanExpired: cleanReaderCodes } as unknown as ReaderCodesService,
      createMockLogger(),
    );

    const result = await scheduler.handleDailyCleanup();
    expect(result).toBeNull();
    expect(cleanExpiredResources).not.toHaveBeenCalled();
    expect(cleanExpired).not.toHaveBeenCalled();
    expect(cleanReaderSessions).not.toHaveBeenCalled();
    expect(cleanReaderCodes).not.toHaveBeenCalled();
  });

  it('cron.enabled 为 true 时严格串行执行四项清理，并隔离单步异常', async () => {
    const order: Array<string> = [];
    const cleanExpiredResources = vi.fn<() => Promise<number>>().mockImplementation(async () => {
      order.push('resources');
      throw new Error('resources cleanup boom');
    });
    const cleanExpired = vi.fn<() => Promise<number>>().mockImplementation(async () => {
      order.push('sessions');
      return 7;
    });
    const cleanReaderSessions = vi.fn<() => Promise<number>>().mockImplementation(async () => {
      order.push('readerSessions');
      return 2;
    });
    const cleanReaderCodes = vi.fn<() => Promise<number>>().mockImplementation(async () => {
      order.push('readerCodes');
      return 4;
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
      { cleanExpiredResources } as unknown as ResourcesService,
      { cleanExpired } as unknown as SessionsService,
      { cleanExpired: cleanReaderSessions } as unknown as ReaderSessionsService,
      { cleanExpired: cleanReaderCodes } as unknown as ReaderCodesService,
      logger,
    );

    const result = await scheduler.handleDailyCleanup();
    expect(order).toEqual(['resources', 'sessions', 'readerSessions', 'readerCodes']);
    expect(result).toEqual({
      resourcesCleaned: 0,
      sessionsCleaned: 7,
      readerSessionsCleaned: 2,
      readerCodesCleaned: 4,
      failures: ['resources'],
    });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

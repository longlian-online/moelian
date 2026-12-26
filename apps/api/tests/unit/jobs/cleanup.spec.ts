import { Reflector } from '@nestjs/core';
import { Locks, LocksEvents, LocksStorage } from '@nestjs/locks';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { JobRegistryService } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import {
  CLEANUP_EXPIRED_RESOURCES_JOB,
  CLEANUP_EXPIRED_SESSIONS_JOB,
  CLEANUP_EXPIRED_USER_SESSIONS_JOB,
  CleanupScheduler,
} from '#jobs/cleanup/cleanup.scheduler.ts';
import type { ResourcesService } from '#modules/resources/resources.service.ts';
import type { SessionsService } from '#modules/sessions/sessions.service.ts';
import type { UserSessionsService } from '#modules/sessions/user-sessions.service.ts';
import { SITE_TIME_ZONE } from '@moelian/contracts/common';

const createMockLogger = (): AppLoggerService =>
  ({
    info: vi.fn<(...args: Array<unknown>) => void>(),
    warn: vi.fn<(...args: Array<unknown>) => void>(),
    error: vi.fn<(...args: Array<unknown>) => void>(),
    debug: vi.fn<(...args: Array<unknown>) => void>(),
  }) as unknown as AppLoggerService;

const createLocks = (): Locks => new Locks(new LocksStorage(), new LocksEvents());

describe('CleanupScheduler 定时清理调度', () => {
  it('三个独立清理任务的 Cron 元数据均绑定站点时区真源 SITE_TIME_ZONE', () => {
    const reflector = new Reflector();

    const resourcesHandler: unknown = Object.getOwnPropertyDescriptor(
      CleanupScheduler.prototype,
      'handleExpiredResourcesCleanup',
    )?.value;
    expect(resourcesHandler).toBeTypeOf('function');
    if (typeof resourcesHandler !== 'function') return;
    expect(reflector.get('SCHEDULE_CRON_OPTIONS', resourcesHandler)).toEqual({
      name: CLEANUP_EXPIRED_RESOURCES_JOB,
      timeZone: SITE_TIME_ZONE,
      cronTime: '0 0 5 * * *',
    });

    const sessionsHandler: unknown = Object.getOwnPropertyDescriptor(
      CleanupScheduler.prototype,
      'handleExpiredSessionsCleanup',
    )?.value;
    expect(sessionsHandler).toBeTypeOf('function');
    if (typeof sessionsHandler !== 'function') return;
    expect(reflector.get('SCHEDULE_CRON_OPTIONS', sessionsHandler)).toEqual({
      name: CLEANUP_EXPIRED_SESSIONS_JOB,
      timeZone: SITE_TIME_ZONE,
      cronTime: '0 5 5 * * *',
    });

    const userSessionsHandler: unknown = Object.getOwnPropertyDescriptor(
      CleanupScheduler.prototype,
      'handleExpiredUserSessionsCleanup',
    )?.value;
    expect(userSessionsHandler).toBeTypeOf('function');
    if (typeof userSessionsHandler !== 'function') return;
    expect(reflector.get('SCHEDULE_CRON_OPTIONS', userSessionsHandler)).toEqual({
      name: CLEANUP_EXPIRED_USER_SESSIONS_JOB,
      timeZone: SITE_TIME_ZONE,
      cronTime: '0 10 5 * * *',
    });
  });

  it('onModuleInit 注册三个独立清理任务，并委托 JobRunnerService 传入 runAt 执行', async () => {
    const cleanExpiredResources = vi.fn<(runAt: Date) => Promise<number>>().mockResolvedValue(2);
    const cleanExpired = vi.fn<(runAt: Date) => Promise<number>>().mockResolvedValue(5);
    const cleanExpiredUserSessions = vi.fn<(runAt: Date) => Promise<number>>().mockResolvedValue(7);
    const registry = new JobRegistryService();
    const runner = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      createLocks(),
      createMockLogger(),
    );

    const scheduler = new CleanupScheduler(
      runner,
      registry,
      { cleanExpiredResources } as unknown as ResourcesService,
      { cleanExpired } as unknown as SessionsService,
      { cleanExpired: cleanExpiredUserSessions } as unknown as UserSessionsService,
    );
    scheduler.onModuleInit();

    expect(registry.list().map((item) => item.name)).toEqual([
      CLEANUP_EXPIRED_RESOURCES_JOB,
      CLEANUP_EXPIRED_SESSIONS_JOB,
      CLEANUP_EXPIRED_USER_SESSIONS_JOB,
    ]);

    const resResult = await scheduler.handleExpiredResourcesCleanup();
    expect(resResult).toMatchObject({ status: 'completed', result: { cleanedCount: 2 } });
    expect(cleanExpiredResources).toHaveBeenCalledWith(expect.any(Date));

    const sessionsResult = await scheduler.handleExpiredSessionsCleanup();
    expect(sessionsResult).toMatchObject({ status: 'completed', result: { cleanedCount: 5 } });
    expect(cleanExpired).toHaveBeenCalledWith(expect.any(Date));

    const userSessionsResult = await scheduler.handleExpiredUserSessionsCleanup();
    expect(userSessionsResult).toMatchObject({ status: 'completed', result: { cleanedCount: 7 } });
    expect(cleanExpiredUserSessions).toHaveBeenCalledWith(expect.any(Date));
  });

  it('cron.enabled 为 false 时三个清理任务均跳过且不调用 Service', async () => {
    const cleanExpiredResources = vi.fn<(runAt: Date) => Promise<number>>().mockResolvedValue(2);
    const cleanExpired = vi.fn<(runAt: Date) => Promise<number>>().mockResolvedValue(3);
    const cleanExpiredUserSessions = vi.fn<(runAt: Date) => Promise<number>>().mockResolvedValue(4);
    const runner = new JobRunnerService(
      { cron: { enabled: false } } as unknown as AppConfigService,
      createLocks(),
      createMockLogger(),
    );

    const scheduler = new CleanupScheduler(
      runner,
      new JobRegistryService(),
      { cleanExpiredResources } as unknown as ResourcesService,
      { cleanExpired } as unknown as SessionsService,
      { cleanExpired: cleanExpiredUserSessions } as unknown as UserSessionsService,
    );
    scheduler.onModuleInit();

    await expect(scheduler.handleExpiredResourcesCleanup()).resolves.toEqual({
      status: 'disabled',
    });
    await expect(scheduler.handleExpiredSessionsCleanup()).resolves.toEqual({
      status: 'disabled',
    });
    await expect(scheduler.handleExpiredUserSessionsCleanup()).resolves.toEqual({
      status: 'disabled',
    });
    expect(cleanExpiredResources).not.toHaveBeenCalled();
    expect(cleanExpired).not.toHaveBeenCalled();
    expect(cleanExpiredUserSessions).not.toHaveBeenCalled();
  });
});

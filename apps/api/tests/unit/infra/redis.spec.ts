import { InMemoryLockStore, LocksStorage } from '@nestjs/locks';
import { Test } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { parseEnv } from '#infra/config/env.schema.ts';
import { LockModule } from '#infra/lock/lock.module.ts';
import { RedisLockStore } from '#infra/lock/redis-lock.store.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { RedisModule } from '#infra/redis/redis.module.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';

const BASE_ENV = {
  DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_api_test',
  JWT_SECRET: 'test-jwt-secret-must-be-at-least-32-characters-long',
};

describe('RedisModule 生命周期与 LockModule 装配', () => {
  it('非 ready 状态（wait / connecting / reconnecting）直接 disconnect 而非 quit，避免停机挂起', async () => {
    for (const status of ['wait', 'connecting', 'reconnecting'] as const) {
      const quit = vi.fn<() => Promise<'OK'>>().mockResolvedValue('OK');
      const disconnect = vi.fn<() => void>();
      const fakeRedis = { status, quit, disconnect } as unknown as Redis;

      const mod = new RedisModule(fakeRedis);
      await mod.onApplicationShutdown();

      expect(quit).not.toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalledTimes(1);
    }
  });

  it('ready 状态限时优雅 quit，超时或抛错时回退 disconnect；end 或 null 幂等返回', async () => {
    const quitOk = vi.fn<() => Promise<'OK'>>().mockResolvedValue('OK');
    const disconnectOk = vi.fn<() => void>();
    await new RedisModule({
      status: 'ready',
      quit: quitOk,
      disconnect: disconnectOk,
    } as unknown as Redis).onApplicationShutdown();
    expect(quitOk).toHaveBeenCalledTimes(1);
    expect(disconnectOk).not.toHaveBeenCalled();

    const quitErr = vi.fn<() => Promise<'OK'>>().mockRejectedValue(new Error('socket closed'));
    const disconnectFallback = vi.fn<() => void>();
    await new RedisModule({
      status: 'ready',
      quit: quitErr,
      disconnect: disconnectFallback,
    } as unknown as Redis).onApplicationShutdown();
    expect(disconnectFallback).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    try {
      const { promise: hangingQuit, reject: rejectQuit } = Promise.withResolvers<'OK'>();
      const disconnectOnTimeout = vi.fn<() => void>(() => {
        // 模拟 ioredis.disconnect() 刷新 offlineQueue 导致原 quit() Promise 在超时后异步拒绝。
        rejectQuit(new Error('Connection is closed.'));
      });
      const shutdownPromise = new RedisModule({
        status: 'ready',
        quit: () => hangingQuit,
        disconnect: disconnectOnTimeout,
      } as unknown as Redis).onApplicationShutdown();
      await vi.advanceTimersByTimeAsync(2_000);
      await shutdownPromise;
      expect(disconnectOnTimeout).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }

    const quitEnd = vi.fn<() => Promise<'OK'>>();
    await new RedisModule({
      status: 'end',
      quit: quitEnd,
    } as unknown as Redis).onApplicationShutdown();
    await new RedisModule(null).onApplicationShutdown();
    expect(quitEnd).not.toHaveBeenCalled();
  });

  it('LockModule 在配置 REDIS_URL 时注册 RedisLockStore，缺省时自动回退 InMemoryLockStore', async () => {
    const withRedis = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          config: parseEnv({
            ...BASE_ENV,
            NODE_ENV: 'test',
            REDIS_URL: 'redis://127.0.0.1:1',
          }),
        }),
        ObservabilityModule,
        RedisModule,
        LockModule,
      ],
    }).compile();
    await withRedis.init();
    expect(withRedis.get(REDIS_CLIENT)).not.toBeNull();
    expect(withRedis.get(LocksStorage).source).toBeInstanceOf(RedisLockStore);
    await withRedis.close();

    const withoutRedis = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          config: parseEnv({
            ...BASE_ENV,
            NODE_ENV: 'test',
          }),
        }),
        ObservabilityModule,
        RedisModule,
        LockModule,
      ],
    }).compile();
    await withoutRedis.init();
    expect(withoutRedis.get(REDIS_CLIENT)).toBeNull();
    expect(withoutRedis.get(LocksStorage).source).toBeInstanceOf(InMemoryLockStore);
    await withoutRedis.close();
  });
});

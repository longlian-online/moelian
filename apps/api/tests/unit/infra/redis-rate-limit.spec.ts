import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { RedisRateLimitStorage } from '#infra/security/redis-rate-limit.storage.ts';
import type { RedisRateLimitEvalClient } from '#infra/security/redis-rate-limit.storage.ts';

const createConfig = (keyPrefix = 'moelian'): AppConfigService =>
  ({
    redis: { url: undefined, keyPrefix },
  }) as unknown as AppConfigService;

describe('RedisRateLimitStorage', () => {
  it('REDIS_CLIENT 为 null 时自动回退进程内限流存储，并支持冷却期与窗口过期重置', async () => {
    const storage = new RedisRateLimitStorage(null, createConfig());
    const baseMs = 1_700_000_000_000;

    try {
      const hit1 = await storage.increment('k1', 60_000, 2, 30_000, 'public.works.get', baseMs);
      const hit2 = await storage.increment(
        'k1',
        60_000,
        2,
        30_000,
        'public.works.get',
        baseMs + 1_000,
      );
      const hit3 = await storage.increment(
        'k1',
        60_000,
        2,
        30_000,
        'public.works.get',
        baseMs + 2_000,
      );
      const duringBlock = await storage.increment(
        'k1',
        60_000,
        2,
        30_000,
        'public.works.get',
        baseMs + 10_000,
      );
      const afterBlock = await storage.increment(
        'k1',
        60_000,
        2,
        30_000,
        'public.works.get',
        baseMs + 33_000,
      );

      expect(hit1.isBlocked).toBe(false);
      expect(hit2.isBlocked).toBe(false);
      expect(hit3.isBlocked).toBe(true);
      expect(hit3.timeToBlockExpire).toBe(30);
      expect(duringBlock.isBlocked).toBe(true);
      expect(duringBlock.timeToBlockExpire).toBe(22);
      expect(afterBlock.isBlocked).toBe(false);
      expect(afterBlock.totalHits).toBe(1);
    } finally {
      storage.onApplicationShutdown();
    }
  });

  it('存在 Redis 客户端时使用同槽 Hash Tag 执行 Lua 限流脚本并换算秒级 TTL', async () => {
    const evalMock = vi
      .fn<RedisRateLimitEvalClient['eval']>()
      .mockResolvedValueOnce([1, 59_500, 0, 0])
      .mockResolvedValueOnce([3, 45_000, 1, 120_000]);

    const storage = new RedisRateLimitStorage({ eval: evalMock }, createConfig('prod'));

    try {
      const allowed = await storage.increment(
        'user-1',
        60_000,
        2,
        120_000,
        'public.chapters.getContent',
      );
      expect(allowed).toEqual({
        totalHits: 1,
        timeToExpire: 60,
        isBlocked: false,
        timeToBlockExpire: 0,
      });

      const blocked = await storage.increment(
        'user-1',
        60_000,
        2,
        120_000,
        'public.chapters.getContent',
      );
      expect(blocked).toEqual({
        totalHits: 3,
        timeToExpire: 45,
        isBlocked: true,
        timeToBlockExpire: 120,
      });

      expect(evalMock).toHaveBeenCalledTimes(2);
      const firstCall = evalMock.mock.calls[0];
      expect(firstCall?.[1]).toBe(2);
      expect(firstCall?.[2]).toBe('prod:rl:bucket:{public.chapters.getContent:user-1}:hits');
      expect(firstCall?.[3]).toBe('prod:rl:bucket:{public.chapters.getContent:user-1}:block');
      expect(firstCall?.[4]).toBe(60_000);
      expect(firstCall?.[5]).toBe(2);
      expect(firstCall?.[6]).toBe(120_000);
    } finally {
      storage.onApplicationShutdown();
    }
  });

  it('Redis 执行抛错时记录告警并降级本地内存限流', async () => {
    const evalMock = vi
      .fn<RedisRateLimitEvalClient['eval']>()
      .mockRejectedValue(new Error('redis down'));
    const warnMock = vi.fn<() => void>();
    const logger = { warn: warnMock } as unknown as AppLoggerService;

    const storage = new RedisRateLimitStorage({ eval: evalMock }, createConfig(), logger);

    try {
      const hit1 = await storage.increment('k-err', 60_000, 1, 60_000, 'global.default');
      const hit2 = await storage.increment('k-err', 60_000, 1, 60_000, 'global.default');

      expect(hit1.isBlocked).toBe(false);
      expect(hit2.isBlocked).toBe(true);
      expect(warnMock).toHaveBeenCalledTimes(2);
    } finally {
      storage.onApplicationShutdown();
    }
  });
});

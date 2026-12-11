import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { InMemoryLockService } from '#infra/lock/in-memory-lock.service.ts';
import { RedisLockService } from '#infra/lock/redis-lock.service.ts';

describe('DistributedLockService (InMemory & Redis)', () => {
  it('InMemoryLockService 支持互斥抢锁、TTL 过期自动释放及归属校验释放', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-11T08:00:00.000Z'));
      const lock = new InMemoryLockService();

      const handleA = await lock.tryAcquire({ key: 'job:demo', ttlSec: 60, ownerId: 'owner-a' });
      expect(handleA).not.toBeNull();

      // 同键互斥
      await expect(
        lock.tryAcquire({ key: 'job:demo', ttlSec: 60, ownerId: 'owner-b' }),
      ).resolves.toBeNull();

      // 非持锁者无法释放
      await expect(lock.release('job:demo', 'owner-b')).resolves.toBe(false);

      // 持锁者正常释放后可重新抢锁
      await expect(handleA?.release()).resolves.toBe(true);
      const handleB = await lock.tryAcquire({ key: 'job:demo', ttlSec: 10, ownerId: 'owner-b' });
      expect(handleB?.ownerId).toBe('owner-b');

      // 超过 TTL 后自动可被新实例抢占，且旧 owner 无法误删新锁
      vi.advanceTimersByTime(10_000);
      const handleC = await lock.tryAcquire({ key: 'job:demo', ttlSec: 60, ownerId: 'owner-c' });
      expect(handleC?.ownerId).toBe('owner-c');
      await expect(lock.release('job:demo', 'owner-b')).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('withLock 在业务成功或抛错时均释放锁，并隔离释放异常', async () => {
    const lock = new InMemoryLockService();
    const res = await lock.withLock({ key: 'job:ok', ttlSec: 30 }, async () => 42);
    expect(res).toEqual({ acquired: true, value: 42 });

    // 锁已释放，可再次获取
    const reacquired = await lock.tryAcquire({ key: 'job:ok', ttlSec: 30 });
    expect(reacquired).not.toBeNull();
    await reacquired?.release();

    const releaseBoom = new Error('redis release failed');
    const onReleaseError = vi.fn<(err: unknown) => void>();
    vi.spyOn(lock, 'release').mockRejectedValueOnce(releaseBoom);
    const resWithReleaseErr = await lock.withLock(
      { key: 'job:release-err', ttlSec: 30 },
      async () => 'done',
      onReleaseError,
    );
    expect(resWithReleaseErr).toEqual({ acquired: true, value: 'done' });
    expect(onReleaseError).toHaveBeenCalledWith(releaseBoom, expect.anything());
  });

  it('RedisLockService 使用固定 TTL SET NX EX 加锁并通过 Lua 脚本校验归属释放', async () => {
    const set = vi.fn<(...args: Array<unknown>) => Promise<string | null>>();
    const evalFn = vi.fn<(...args: Array<unknown>) => Promise<number>>();
    const fakeRedis = { set, eval: evalFn } as unknown as Redis;
    const fakeConfig = { redis: { keyPrefix: 'moelian-test' } } as unknown as AppConfigService;
    const service = new RedisLockService(fakeRedis, fakeConfig);

    set.mockResolvedValueOnce('OK');
    const handle = await service.tryAcquire({
      key: 'job:work-metrics',
      ttlSec: 300,
      ownerId: 'run-1',
    });
    expect(handle).not.toBeNull();
    expect(set).toHaveBeenCalledWith(
      'moelian-test:lock:job:work-metrics',
      'run-1',
      'EX',
      300,
      'NX',
    );

    evalFn.mockResolvedValueOnce(1);
    await expect(handle?.release()).resolves.toBe(true);
    expect(evalFn).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('del', KEYS[1])"),
      1,
      'moelian-test:lock:job:work-metrics',
      'run-1',
    );

    set.mockResolvedValueOnce(null);
    await expect(
      service.tryAcquire({ key: 'job:work-metrics', ttlSec: 300, ownerId: 'run-2' }),
    ).resolves.toBeNull();
  });

  it('RedisLockService 在 Redis 客户端未初始化时抛错', async () => {
    const fakeConfig = { redis: { keyPrefix: 'moelian' } } as unknown as AppConfigService;
    const service = new RedisLockService(null, fakeConfig);
    await expect(service.tryAcquire({ key: 'job:x', ttlSec: 60 })).rejects.toThrow(
      'Redis 客户端未初始化',
    );
    await expect(service.release('job:x', 'owner-1')).resolves.toBe(false);
  });
});

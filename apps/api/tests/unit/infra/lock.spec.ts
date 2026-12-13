import { LocksStorage } from '@nestjs/locks';
import { lockStoreContract } from '@nestjs/locks/testing';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { RedisLockStore } from '#infra/lock/redis-lock.store.ts';
import type { RedisEvalClient } from '#infra/lock/redis-lock.store.ts';

class FakeRedisEvalClient implements RedisEvalClient {
  private readonly entries = new Map<string, { owner: string; expiresAt: number }>();
  private counter = 0;
  nowMs = 1_000;

  async eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown> {
    const keys = args.slice(0, numKeys).map(String);
    const argv = args.slice(numKeys);
    const lockKey = keys[0] ?? '';

    const current = this.entries.get(lockKey);
    if (current && current.expiresAt <= this.nowMs) {
      this.entries.delete(lockKey);
    }

    if (script.includes("'NX', 'PX'")) {
      const owner = String(argv[0]);
      const ttlMs = Number(argv[1]);
      if (this.entries.has(lockKey)) {
        return 0;
      }
      this.entries.set(lockKey, { owner, expiresAt: this.nowMs + ttlMs });
      this.counter += 1;
      return this.counter;
    }

    if (script.includes("'PEXPIRE'")) {
      const owner = String(argv[0]);
      const ttlMs = Number(argv[1]);
      const entry = this.entries.get(lockKey);
      if (!entry || entry.owner !== owner) {
        return 0;
      }
      entry.expiresAt = this.nowMs + ttlMs;
      return 1;
    }

    if (script.includes("'DEL'")) {
      const owner = String(argv[0]);
      const entry = this.entries.get(lockKey);
      if (!entry || entry.owner !== owner) {
        return 0;
      }
      this.entries.delete(lockKey);
      return 1;
    }

    throw new Error(`Unsupported Lua script: ${script}`);
  }
}

describe('RedisLockStore (@nestjs/locks LockStore)', () => {
  const fakeRedis = new FakeRedisEvalClient();
  const fakeConfig = { redis: { keyPrefix: 'moelian-test' } } as unknown as AppConfigService;

  const contractCases = lockStoreContract(
    () => new RedisLockStore(fakeRedis, fakeConfig, new LocksStorage()),
    {
      concurrent: true,
      advanceTime: (ms) => {
        fakeRedis.nowMs += ms;
      },
    },
  );

  for (const testCase of contractCases) {
    it(`contract: ${testCase.name}`, async () => {
      await expect(testCase.run()).resolves.toBeUndefined();
    });
  }

  it('向 LocksStorage 自动注册，并使用带 {locks} Hash Tag 的原子 Lua 键空间', async () => {
    const evalFn = vi.fn<RedisEvalClient['eval']>();
    const storage = new LocksStorage();
    const store = new RedisLockStore({ eval: evalFn }, fakeConfig, storage);
    expect(storage.source).toBe(store);

    evalFn.mockResolvedValueOnce(7);
    await expect(store.acquire('job:work-metrics', 'owner-1', 30_000)).resolves.toEqual({
      acquired: true,
      fencingToken: 7,
    });
    expect(evalFn).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('SET', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2])"),
      2,
      'moelian-test:{locks}:key:job:work-metrics',
      'moelian-test:{locks}:fencing-token',
      'owner-1',
      30_000,
    );

    evalFn.mockResolvedValueOnce(1);
    await expect(store.renew('job:work-metrics', 'owner-1', 30_000)).resolves.toBe(true);
    expect(evalFn).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('PEXPIRE', KEYS[1], ARGV[2])"),
      1,
      'moelian-test:{locks}:key:job:work-metrics',
      'owner-1',
      30_000,
    );

    evalFn.mockResolvedValueOnce(1);
    await expect(store.release('job:work-metrics', 'owner-1')).resolves.toBe(true);
    expect(evalFn).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('DEL', KEYS[1])"),
      1,
      'moelian-test:{locks}:key:job:work-metrics',
      'owner-1',
    );
  });

  it('拒绝非法非正整数 TTL（acquire / renew）', async () => {
    const evalFn = vi.fn<RedisEvalClient['eval']>();
    const store = new RedisLockStore({ eval: evalFn }, fakeConfig, new LocksStorage());

    await expect(store.acquire('job:bad', 'owner-1', 0)).rejects.toThrow(RangeError);
    await expect(store.acquire('job:bad', 'owner-1', -100)).rejects.toThrow(RangeError);
    await expect(store.renew('job:bad', 'owner-1', 1.5)).rejects.toThrow(RangeError);
    expect(evalFn).not.toHaveBeenCalled();
  });
});

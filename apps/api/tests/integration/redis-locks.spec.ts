import { LocksStorage } from '@nestjs/locks';
import type { LockAcquireResult, LockStore } from '@nestjs/locks';
import { lockStoreContract } from '@nestjs/locks/testing';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { RedisLockStore } from '#infra/lock/redis-lock.store.ts';

const TEST_REDIS_URL = process.env.API_TEST_REDIS_URL?.trim();

/** 轮询分派到多条独立 Redis 连接，确保并发契约用例的 16 个调用方真正跨连接竞争。 */
class PooledRedisLockStore implements LockStore {
  private next = 0;

  constructor(private readonly stores: Array<RedisLockStore>) {}

  acquire(key: string, owner: string, ttl: number): Promise<LockAcquireResult> {
    return this.pick().acquire(key, owner, ttl);
  }

  renew(key: string, owner: string, ttl: number): Promise<boolean> {
    return this.pick().renew(key, owner, ttl);
  }

  release(key: string, owner: string): Promise<boolean> {
    return this.pick().release(key, owner);
  }

  private pick(): RedisLockStore {
    const store = this.stores[this.next % this.stores.length];
    this.next += 1;
    if (!store) {
      throw new Error('RedisLockStore 连接池为空');
    }
    return store;
  }
}

describe.runIf(Boolean(TEST_REDIS_URL))(
  'Redis 集成测试：RedisLockStore 多连接并发抢锁、续租与 TTL 过期契约',
  () => {
    const clients: Array<Redis> = [];
    const stores: Array<RedisLockStore> = [];

    if (TEST_REDIS_URL) {
      const config = {
        redis: { keyPrefix: `moelian-it-${process.pid}` },
      } as unknown as AppConfigService;
      for (let i = 0; i < 8; i += 1) {
        const client = new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: 1 });
        clients.push(client);
        stores.push(new RedisLockStore(client, config, new LocksStorage()));
      }
    }

    const pooledStore = new PooledRedisLockStore(stores);
    const cases = lockStoreContract(() => pooledStore, { concurrent: true });

    afterAll(async () => {
      await Promise.all(
        clients.map(async (client) => {
          try {
            await client.quit();
          } catch {
            client.disconnect();
          }
        }),
      );
    });

    for (const testCase of cases) {
      it(`contract: ${testCase.name}`, async () => {
        await expect(testCase.run()).resolves.toBeUndefined();
      }, 30_000);
    }
  },
);

import type { LockAcquireResult, LocksStorage, LockStore } from '@nestjs/locks';

import type { AppConfigService } from '#infra/config/app-config.service.ts';

export interface RedisEvalClient {
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
}

const ACQUIRE_LUA = `
if redis.call('SET', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2]) then
  return redis.call('INCR', KEYS[2])
end
return 0
`;

const RENEW_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`;

const RELEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

const assertValidTtlMs = (ttl: number): void => {
  if (!Number.isSafeInteger(ttl) || ttl < 1) {
    throw new RangeError(`分布式锁 TTL 必须为正整数毫秒，实际收到: ${ttl}`);
  }
};

export class RedisLockStore implements LockStore {
  private readonly keyPrefix: string;
  private readonly fencingCounterKey: string;

  constructor(
    private readonly redis: RedisEvalClient,
    config: AppConfigService,
    storage: LocksStorage,
  ) {
    this.keyPrefix = config.redis.keyPrefix;
    // Hash Tag `{locks}` 确保单机与 Redis Cluster 下锁键与 fencing 计数器落在同一槽位，避免 CROSSSLOT。
    this.fencingCounterKey = `${this.keyPrefix}:{locks}:fencing-token`;
    storage.registerSource(this);
  }

  async acquire(key: string, owner: string, ttl: number): Promise<LockAcquireResult> {
    assertValidTtlMs(ttl);
    const token = Number(
      await this.redis.eval(ACQUIRE_LUA, 2, this.lockKey(key), this.fencingCounterKey, owner, ttl),
    );
    return Number.isSafeInteger(token) && token >= 1
      ? { acquired: true, fencingToken: token }
      : { acquired: false };
  }

  async renew(key: string, owner: string, ttl: number): Promise<boolean> {
    assertValidTtlMs(ttl);
    return (await this.redis.eval(RENEW_LUA, 1, this.lockKey(key), owner, ttl)) === 1;
  }

  async release(key: string, owner: string): Promise<boolean> {
    return (await this.redis.eval(RELEASE_LUA, 1, this.lockKey(key), owner)) === 1;
  }

  private lockKey(key: string): string {
    return `${this.keyPrefix}:{locks}:key:${key}`;
  }
}

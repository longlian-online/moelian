import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { uuidv7 } from 'uuidv7';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';

import { DistributedLockService } from './distributed-lock.service.ts';
import type { LockAcquireOptions, LockHandle } from './distributed-lock.service.ts';

const RELEASE_LOCK_LUA = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0
`;

@Injectable()
export class RedisLockService extends DistributedLockService {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
    private readonly config: AppConfigService,
  ) {
    super();
  }

  async tryAcquire(options: LockAcquireOptions): Promise<LockHandle | null> {
    if (!this.redis) {
      throw new Error('Redis 客户端未初始化，无法获取分布式锁');
    }
    const ownerId = options.ownerId ?? uuidv7();
    const fullKey = this.formatKey(options.key);
    const result = await this.redis.set(fullKey, ownerId, 'EX', options.ttlSec, 'NX');
    if (result !== 'OK') {
      return null;
    }
    return {
      key: options.key,
      ownerId,
      release: () => this.release(options.key, ownerId),
    };
  }

  async release(key: string, ownerId: string): Promise<boolean> {
    if (!this.redis) {
      return false;
    }
    const fullKey = this.formatKey(key);
    const released = await this.redis.eval(RELEASE_LOCK_LUA, 1, fullKey, ownerId);
    return released === 1;
  }

  private formatKey(key: string): string {
    return `${this.config.redis.keyPrefix}:lock:${key}`;
  }
}

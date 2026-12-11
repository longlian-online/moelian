import { Global, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';

import { DistributedLockService } from './distributed-lock.service.ts';
import { InMemoryLockService } from './in-memory-lock.service.ts';
import { RedisLockService } from './redis-lock.service.ts';

@Global()
@Module({
  providers: [
    {
      provide: DistributedLockService,
      inject: [REDIS_CLIENT, AppConfigService],
      useFactory: (redis: Redis | null, config: AppConfigService): DistributedLockService =>
        redis ? new RedisLockService(redis, config) : new InMemoryLockService(),
    },
  ],
  exports: [DistributedLockService],
})
export class LockModule {}

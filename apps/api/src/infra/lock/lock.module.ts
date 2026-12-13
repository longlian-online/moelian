import { Global, Module } from '@nestjs/common';
import { LocksModule, LocksStorage } from '@nestjs/locks';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';

import { RedisLockStore } from './redis-lock.store.ts';

const REDIS_LOCK_STORE_REGISTRATION = Symbol('REDIS_LOCK_STORE_REGISTRATION');

@Global()
@Module({
  imports: [LocksModule.forRoot()],
  providers: [
    {
      provide: REDIS_LOCK_STORE_REGISTRATION,
      inject: [REDIS_CLIENT, AppConfigService, LocksStorage],
      useFactory: (
        redis: Redis | null,
        config: AppConfigService,
        storage: LocksStorage,
      ): RedisLockStore | null => {
        if (!redis) {
          return null;
        }
        return new RedisLockStore(redis, config, storage);
      },
    },
  ],
  exports: [LocksModule],
})
export class LockModule {}

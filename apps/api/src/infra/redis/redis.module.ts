import { Global, Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';

import { REDIS_CLIENT } from './redis.tokens.ts';

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [AppConfigService, AppLoggerService],
      useFactory: (config: AppConfigService, logger: AppLoggerService): Redis | null => {
        if (!config.redis.url) {
          return null;
        }
        const client = new Redis(config.redis.url, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
        });
        // 避免连接异常时触发未监听的 error 事件导致进程崩溃。
        client.on('error', (error: unknown) => {
          logger.warn('Redis 连接异常', { event: 'redis.error', error });
        });
        return client;
      },
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis | null) {}

  async onModuleDestroy(): Promise<void> {
    if (!this.redis || this.redis.status === 'end') {
      return;
    }
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }
}

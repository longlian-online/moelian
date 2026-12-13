import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';

import { REDIS_CLIENT } from './redis.tokens.ts';

const REDIS_QUIT_TIMEOUT_MS = 2_000;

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
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis | null) {}

  // 晚于 onModuleDestroy / beforeApplicationShutdown；仅 ready 连接限时执行 quit，断线/重连态直接 disconnect 防挂起停机。
  async onApplicationShutdown(): Promise<void> {
    if (!this.redis || this.redis.status === 'end') {
      return;
    }
    if (this.redis.status !== 'ready') {
      this.redis.disconnect();
      return;
    }

    const { promise: timeoutPromise, resolve: onTimeout } = Promise.withResolvers<'timeout'>();
    const timer = setTimeout(() => {
      onTimeout('timeout');
    }, REDIS_QUIT_TIMEOUT_MS);
    try {
      const quitOutcome = this.redis.quit().then(
        () => 'quit' as const,
        () => 'failed' as const,
      );
      const outcome = await Promise.race([quitOutcome, timeoutPromise]);
      if (outcome !== 'quit') {
        this.redis.disconnect();
      }
    } catch {
      this.redis.disconnect();
    } finally {
      clearTimeout(timer);
    }
  }
}

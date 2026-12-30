import {
  ExecutionContext,
  Global,
  Injectable,
  MiddlewareConsumer,
  Module,
  NestModule,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { ThrottlerLimitDetail } from '@nestjs/throttler';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';

import {
  BOUNDED_JSON_ROUTES,
  BoundedJsonMiddleware,
  DEFAULT_BOUNDED_JSON_ROUTES,
} from './bounded-json.middleware.ts';
import { JwtAuthGuard } from './jwt-auth.guard.ts';
import { PublicRateLimitEvaluatorRegistry } from './public-rate-limit-evaluator.ts';
import { PublicRateLimitGuard } from './public-rate-limit.guard.ts';
import { RedisThrottlerStorage } from './redis-throttler.storage.ts';
import { UserAuthGuard } from './user-auth.guard.ts';
import { UserSessionVerifierRegistry } from './user-session-verifier.ts';

@Injectable()
class AppThrottlerGuard extends ThrottlerGuard {
  protected override async throwThrottlingException(
    _context: ExecutionContext,
    throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    const retryAfterSeconds = Math.max(1, Math.ceil(throttlerLimitDetail.timeToBlockExpire));
    throw new AppError('TOO_MANY_REQUESTS', undefined, {
      data: { retryAfterSeconds },
    });
  }
}

@Global()
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [
        AppConfigService,
        { token: REDIS_CLIENT, optional: true },
        { token: AppLoggerService, optional: true },
      ],
      useFactory: (config: AppConfigService, redis?: Redis | null, logger?: AppLoggerService) => ({
        throttlers: [
          {
            name: 'default',
            ttl: 60_000,
            limit: 300,
          },
        ],
        storage: new RedisThrottlerStorage(redis ?? null, config, logger),
      }),
    }),
  ],
  providers: [
    {
      provide: BOUNDED_JSON_ROUTES,
      useValue: DEFAULT_BOUNDED_JSON_ROUTES,
    },
    BoundedJsonMiddleware,
    UserSessionVerifierRegistry,
    PublicRateLimitEvaluatorRegistry,
    {
      provide: APP_GUARD,
      useClass: PublicRateLimitGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AppThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: UserAuthGuard,
    },
  ],
  exports: [
    BOUNDED_JSON_ROUTES,
    BoundedJsonMiddleware,
    UserSessionVerifierRegistry,
    PublicRateLimitEvaluatorRegistry,
  ],
})
export class SecurityModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(BoundedJsonMiddleware).forRoutes('*');
  }
}

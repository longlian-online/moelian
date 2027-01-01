import {
  ExecutionContext,
  Global,
  Injectable,
  MiddlewareConsumer,
  Module,
  NestModule,
  Optional,
} from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import type { NodeRequest } from '@nestjs/platform-node';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  ThrottlerModule,
} from '@nestjs/throttler';
import type {
  ThrottlerLimitDetail,
  ThrottlerModuleOptions,
  ThrottlerStorage,
} from '@nestjs/throttler';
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
import { RedisThrottlerStorage } from './redis-throttler.storage.ts';
import { UserAuthGuard } from './user-auth.guard.ts';
import { UserSessionVerifierRegistry } from './user-session-verifier.ts';

@Injectable()
class AppThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    @Optional() private readonly appLogger?: AppLoggerService,
  ) {
    super(options, storageService, reflector);
  }

  protected override async throwThrottlingException(
    context: ExecutionContext,
    throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    const retryAfterSeconds = Math.max(1, Math.ceil(throttlerLimitDetail.timeToBlockExpire));
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest<NodeRequest>();
      const route = typeof req.route?.path === 'string' ? req.route.path : (req.url ?? '');
      this.appLogger?.warn('请求触发接口限流', {
        event: 'rate_limit.rejected',
        ip: throttlerLimitDetail.tracker,
        method: req.method,
        route,
        limit: throttlerLimitDetail.limit,
        retryAfterSeconds,
      });
    }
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
  exports: [BOUNDED_JSON_ROUTES, BoundedJsonMiddleware, UserSessionVerifierRegistry],
})
export class SecurityModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(BoundedJsonMiddleware).forRoutes('*');
  }
}

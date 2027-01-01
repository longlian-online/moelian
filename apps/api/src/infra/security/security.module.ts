import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import {
  BOUNDED_JSON_ROUTES,
  BoundedJsonMiddleware,
  DEFAULT_BOUNDED_JSON_ROUTES,
} from './bounded-json.middleware.ts';
import { JwtAuthGuard } from './jwt-auth.guard.ts';
import { RateLimitEvaluatorRegistry } from './rate-limit-evaluator.ts';
import { AppRateLimitGuard } from './rate-limit.guard.ts';
import { RedisRateLimitStorage } from './redis-rate-limit.storage.ts';
import { UserAuthGuard } from './user-auth.guard.ts';
import { UserSessionVerifierRegistry } from './user-session-verifier.ts';

@Global()
@Module({
  providers: [
    {
      provide: BOUNDED_JSON_ROUTES,
      useValue: DEFAULT_BOUNDED_JSON_ROUTES,
    },
    BoundedJsonMiddleware,
    UserSessionVerifierRegistry,
    RedisRateLimitStorage,
    RateLimitEvaluatorRegistry,
    {
      provide: APP_GUARD,
      useClass: AppRateLimitGuard,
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
    RedisRateLimitStorage,
    RateLimitEvaluatorRegistry,
  ],
})
export class SecurityModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(BoundedJsonMiddleware).forRoutes('*');
  }
}

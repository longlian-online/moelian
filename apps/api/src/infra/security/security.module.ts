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

import { AppError } from '../errors/app-error.ts';
import { ErrorsModule } from '../errors/errors.module.ts';
import {
  BOUNDED_JSON_ROUTES,
  BoundedJsonMiddleware,
  DEFAULT_BOUNDED_JSON_ROUTES,
} from './bounded-json.middleware.ts';
import { JwtAuthGuard } from './jwt-auth.guard.ts';
import { SuperAdminGuard } from './super-admin.guard.ts';

@Injectable()
class AppThrottlerGuard extends ThrottlerGuard {
  protected override async throwThrottlingException(_context: ExecutionContext): Promise<void> {
    throw new AppError('TOO_MANY_REQUESTS');
  }
}

@Global()
@Module({
  imports: [
    ErrorsModule,
    ThrottlerModule.forRoot({
      throttlers: [
        {
          name: 'default',
          ttl: 60_000,
          limit: 300,
        },
      ],
    }),
  ],
  providers: [
    {
      provide: BOUNDED_JSON_ROUTES,
      useValue: DEFAULT_BOUNDED_JSON_ROUTES,
    },
    BoundedJsonMiddleware,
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
      useClass: SuperAdminGuard,
    },
  ],
  exports: [BOUNDED_JSON_ROUTES, BoundedJsonMiddleware],
})
export class SecurityModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(BoundedJsonMiddleware).forRoutes('*');
  }
}

import {
  ExecutionContext,
  Global,
  HttpException,
  HttpStatus,
  Injectable,
  MiddlewareConsumer,
  Module,
  NestModule,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { PUBLIC_ERRORS } from '@moelian/contracts/errors';

import { getRequestContext } from '../observability/request-context.ts';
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
    const requestContext = getRequestContext();
    if (requestContext) {
      requestContext.errorCode = 'TOO_MANY_REQUESTS';
    }
    throw new HttpException(
      {
        defined: true,
        code: 'TOO_MANY_REQUESTS',
        status: HttpStatus.TOO_MANY_REQUESTS,
        message: PUBLIC_ERRORS.TOO_MANY_REQUESTS.message,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

@Global()
@Module({
  imports: [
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

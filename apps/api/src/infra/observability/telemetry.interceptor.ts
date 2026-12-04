import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { RPCType } from '@opentelemetry/core';
import type { Observable } from 'rxjs';

import { getRequestContext } from './request-context.ts';

@Injectable()
export class TelemetryInterceptor implements NestInterceptor {
  intercept(executionContext: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (executionContext.getType() !== 'http') {
      return next.handle();
    }

    const req = executionContext.switchToHttp().getRequest<NodeRequest>();
    const requestContext = getRequestContext();
    const routePath = req.route?.path;
    if (requestContext && typeof routePath === 'string' && routePath.length > 0) {
      requestContext.route = routePath;
      if (requestContext.rpc?.type === RPCType.HTTP) {
        requestContext.rpc.route = routePath;
      }
    }

    return next.handle();
  }
}

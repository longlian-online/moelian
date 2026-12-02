import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { context, SpanStatusCode, trace } from '@opentelemetry/api';
import { getRPCMetadata, RPCType } from '@opentelemetry/core';
import type { Observable } from 'rxjs';

import { ERROR_STATUS_MAP } from '@moelian/contracts/errors';

import {
  getTelemetryState,
  HTTP_SERVER_SPAN_KEY,
  HTTP_SPAN_RESULT_KEY,
} from '../../instrumentation.ts';
import { AppLoggerService } from './logger.service.ts';
import {
  createRequestContext,
  getRequestContext,
  RequestContextData,
  requestContextStorage,
} from './request-context.ts';

type HttpOutcome = 'success' | 'business_rejection' | 'client_error' | 'system_error' | 'aborted';

const SERVER_ERROR_THRESHOLD = ERROR_STATUS_MAP.INTERNAL_SERVER_ERROR;
const CLIENT_ERROR_THRESHOLD = ERROR_STATUS_MAP.BAD_REQUEST;

const resolveOutcome = (
  requestContext: RequestContextData,
  statusCode: number,
  aborted: boolean,
): HttpOutcome => {
  if (aborted) return 'aborted';
  if (requestContext.systemError || statusCode >= SERVER_ERROR_THRESHOLD) return 'system_error';
  if (requestContext.errorCode) return 'business_rejection';
  if (statusCode >= CLIENT_ERROR_THRESHOLD) return 'client_error';
  return 'success';
};

const syncRequestSpan = (
  requestContext: RequestContextData,
  statusCode: number,
  aborted: boolean,
): void => {
  if (!requestContext.span) return;
  const outcome = resolveOutcome(requestContext, statusCode, aborted);
  requestContext.span.updateName(`${requestContext.method} ${requestContext.route}`);
  requestContext.span.setAttribute('http.route', requestContext.route);
  requestContext.span.setAttribute('app.outcome', outcome);
  requestContext.span.setAttribute('request_id', requestContext.requestId);
  if (requestContext.errorCode !== undefined) {
    requestContext.span.setAttribute('app.error_code', requestContext.errorCode);
  }
  const rpc = requestContext.rpc ?? getRPCMetadata(context.active());
  if (rpc?.type === RPCType.HTTP) {
    rpc.route = requestContext.route;
  }
  if (outcome === 'aborted' || outcome === 'system_error') {
    requestContext.span.setStatus({ code: SpanStatusCode.ERROR });
  }
};

export type RequestTelemetryMiddleware = (
  req: NodeRequest,
  res: NodeResponse,
  next: (error?: unknown) => void,
) => void;

/**
 * 根 HTTP 遥测中间件：必须先于守卫、限流、413/415 流式校验和 404 兜底挂载，
 * 保证所有响应携带 X-Request-Id / X-Trace-Id 并受 AsyncLocalStorage 与 OTel 覆盖。
 */
export const createRequestTelemetryMiddleware = (
  logger: AppLoggerService,
): RequestTelemetryMiddleware => {
  const telemetry = getTelemetryState();
  const requestsCounter = telemetry.meter?.createCounter('moelian.http.server.requests', {
    unit: '1',
  });
  const activeRequests = telemetry.meter?.createUpDownCounter('http.server.active_requests', {
    unit: '1',
  });

  return (req, res, next) => {
    const requestContext = createRequestContext(req.method ?? 'HTTP');
    res.setHeader('X-Request-Id', requestContext.requestId);

    const activeSpan = trace.getSpan(context.active());
    if (
      activeSpan &&
      Reflect.get(activeSpan, HTTP_SERVER_SPAN_KEY) === true &&
      !Reflect.get(activeSpan, HTTP_SPAN_RESULT_KEY)
    ) {
      requestContext.span = activeSpan;
      Reflect.set(activeSpan, HTTP_SPAN_RESULT_KEY, requestContext);
    }

    const spanContext =
      requestContext.span?.spanContext() ?? trace.getSpanContext(context.active());
    if (spanContext && trace.isSpanContextValid(spanContext)) {
      res.setHeader('X-Trace-Id', spanContext.traceId);
    }

    if (requestContext.span) {
      const rpc = getRPCMetadata(context.active());
      requestContext.rpc = rpc;
      if (rpc?.type === RPCType.HTTP) {
        rpc.route = requestContext.route;
      }
      requestContext.span.setAttribute('request_id', requestContext.requestId);
      requestContext.finalizeSpan = (aborted: boolean) => {
        syncRequestSpan(requestContext, res.statusCode, aborted);
      };
      activeRequests?.add(1);
    }

    let completed = false;
    const finalize = () => {
      if (completed) return;
      completed = true;
      const routePath = req.route?.path;
      if (typeof routePath === 'string' && routePath.length > 0) {
        requestContext.route = routePath;
      }
      const statusCode = res.statusCode;
      const aborted = !res.writableFinished;
      syncRequestSpan(requestContext, statusCode, aborted);

      if (requestContext.span) {
        requestsCounter?.add(1, {
          'http.route': requestContext.route,
          'app.outcome': resolveOutcome(requestContext, statusCode, aborted),
        });
        activeRequests?.add(-1);
      }

      requestContextStorage.run(requestContext, () => {
        logger.info('请求完成', {
          event: 'http.request.completed',
          status_code: statusCode,
          error_code: requestContext.errorCode,
          duration_ms: Math.round((performance.now() - requestContext.startedAt) * 100) / 100,
        });
      });
    };

    res.once('close', finalize);

    requestContextStorage.run(requestContext, () => {
      next();
    });
  };
};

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

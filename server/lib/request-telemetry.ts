import { context, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Meter } from '@opentelemetry/api';
import { getRPCMetadata, RPCType } from '@opentelemetry/core';
import { getResponseStatus, setResponseHeader } from 'h3';
import type { H3Event } from 'h3';

import { ErrorMap } from '#shared/errors';

import { beginRequestLog } from './log-fields';
import { resolveRequestRoute } from './request-route';

/** 将当前请求的路由模板、请求标识和业务结果同步到真实 HTTP span。 */
export const syncRequestSpan = (event: H3Event, options?: { aborted?: boolean }) => {
  const request = beginRequestLog(event);
  if (!request.span) return;
  const route = resolveRequestRoute(event);
  const aborted = Boolean(options?.aborted);
  const status = getResponseStatus(event);
  const outcome = aborted
    ? 'aborted'
    : request.systemError || request.businessCode === ErrorMap.SYSTEM_ERROR.code || status >= 500
      ? 'system_error'
      : request.businessCode
        ? 'business_rejection'
        : status >= 400
          ? 'client_error'
          : 'success';
  request.span.updateName(event.method + ' ' + route);
  request.span.setAttribute('http.route', route);
  request.span.setAttribute('app.outcome', outcome);
  request.span.setAttribute('request_id', request.requestId);
  if (request.businessCode !== undefined)
    request.span.setAttribute('app.business_code', request.businessCode);
  const rpc = request.rpc ?? getRPCMetadata(context.active());
  if (rpc?.type === RPCType.HTTP) rpc.route = route;
  if (aborted || request.systemError || request.businessCode === ErrorMap.SYSTEM_ERROR.code) {
    request.span.setStatus({ code: SpanStatusCode.ERROR });
  }
};

export const recordRequestException = (event: H3Event, error: unknown) => {
  const request = beginRequestLog(event);
  request.systemError = true;
  if (!request.span) return;
  if (!request.exceptionRecorded) {
    request.exceptionRecorded = true;
    request.span.recordException({
      name: error instanceof Error ? error.name : 'Error',
      message: '服务端请求处理失败',
    });
  }
  syncRequestSpan(event);
};

export const observeBusinessCode = (event: H3Event, body: unknown) => {
  const request = beginRequestLog(event);
  if (body && typeof body === 'object' && 'code' in body && typeof body.code === 'number')
    request.businessCode = body.code;
  if (request.businessCode === ErrorMap.SYSTEM_ERROR.code) request.systemError = true;
  syncRequestSpan(event);
};

export const createRequestTelemetry = (meter?: Meter) => {
  const results = meter?.createCounter('moelian.http.server.requests', { unit: '1' });
  const active = meter?.createUpDownCounter('http.server.active_requests', { unit: '1' });
  return {
    start(event: H3Event) {
      const request = beginRequestLog(event);
      const span = trace.getSpan(context.active());
      // 仅由当前真实 HTTP span 的首个 Nitro 请求认领，兼容 EdgeOne 包装 req，同时阻止 SSR 内部请求覆盖外层 span。
      if (
        span &&
        Reflect.get(span, Symbol.for('moelian.http.serverSpan')) === true &&
        !Reflect.get(span, Symbol.for('moelian.http.result'))
      ) {
        request.span = span;
        Reflect.set(span, Symbol.for('moelian.http.result'), request);
      }
      const spanContext = request.span?.spanContext();
      if (spanContext && trace.isSpanContextValid(spanContext))
        setResponseHeader(event, 'X-Trace-Id', spanContext.traceId);
      // 只对真实 HTTP 请求补充业务指标；耗时和请求 span 由官方 HTTP 埋点负责。
      if (!request.span) return;
      const rpc = getRPCMetadata(context.active());
      request.rpc = rpc;
      if (rpc?.type === RPCType.HTTP) {
        const syncRpcRoute = () => {
          rpc.route = resolveRequestRoute(event);
        };
        syncRpcRoute();
        // 在路由匹配写入 context 时同步 rpc.route，确保客户端早于 beforeResponse 中断时官方耗时指标也能带路由。
        if (Object.isExtensible(event.context)) {
          const watchContextRoute = (key: 'matchedRoute' | 'nuxtRoute') => {
            let current: unknown = event.context[key];
            Object.defineProperty(event.context, key, {
              configurable: true,
              enumerable: true,
              get: () => current,
              set: (value: unknown) => {
                current = value;
                syncRpcRoute();
              },
            });
          };
          watchContextRoute('matchedRoute');
          watchContextRoute('nuxtRoute');
        }
      }
      request.span.setAttribute('request_id', request.requestId);
      request.finalizeSpan = (aborted: boolean) => syncRequestSpan(event, { aborted });
      active?.add(1);
      let completed = false;
      const finish = () => {
        if (completed) return;
        completed = true;
        const status = getResponseStatus(event);
        const aborted = !event.node.res.writableFinished;
        const outcome = aborted
          ? 'aborted'
          : request.systemError ||
              request.businessCode === ErrorMap.SYSTEM_ERROR.code ||
              status >= 500
            ? 'system_error'
            : request.businessCode
              ? 'business_rejection'
              : status >= 400
                ? 'client_error'
                : 'success';
        results?.add(1, {
          'http.route': resolveRequestRoute(event),
          'app.outcome': outcome,
        });
        active?.add(-1);
      };
      event.node.res.once('close', finish);
    },
  };
};

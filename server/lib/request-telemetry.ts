import { context, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Meter } from '@opentelemetry/api';
import { getRPCMetadata, RPCType } from '@opentelemetry/core';
import { getResponseStatus, setResponseHeader } from 'h3';
import type { H3Event } from 'h3';

import { ErrorMap } from '~~/shared/errors';

import { beginRequestLog } from './log-fields';

export const recordRequestException = (event: H3Event, error: unknown) => {
  const request = beginRequestLog(event);
  request.systemError = true;
  if (request.exceptionRecorded || !request.span) return;
  request.exceptionRecorded = true;
  request.span.recordException({
    name: error instanceof Error ? error.name : 'Error',
    message: '服务端请求处理失败',
  });
  request.span.setStatus({ code: SpanStatusCode.ERROR });
};

const getMatchedRoute = (event: H3Event): string => {
  const path = event.context.matchedRoute?.path;
  return path && path.length > 0 ? path : 'unmatched';
};

export const observeBusinessCode = (event: H3Event, body: unknown) => {
  const request = beginRequestLog(event);
  if (body && typeof body === 'object' && 'code' in body && typeof body.code === 'number')
    request.businessCode = body.code;
  if (request.businessCode === ErrorMap.SYSTEM_ERROR.code) request.systemError = true;
  const route = getMatchedRoute(event);
  const rpc = getRPCMetadata(context.active());
  if (request.span) {
    request.span.updateName(event.method + ' ' + route);
    request.span.setAttribute('http.route', route);
    request.span.setAttribute(
      'app.outcome',
      request.systemError || getResponseStatus(event) >= 500
        ? 'system_error'
        : request.businessCode
          ? 'business_rejection'
          : getResponseStatus(event) >= 400
            ? 'client_error'
            : 'success',
    );
    if (request.businessCode !== undefined)
      request.span.setAttribute('app.business_code', request.businessCode);
    if (rpc?.type === RPCType.HTTP) rpc.route = route;
    if (request.systemError || request.businessCode === ErrorMap.SYSTEM_ERROR.code)
      request.span.setStatus({ code: SpanStatusCode.ERROR });
  }
};

export const createRequestTelemetry = (meter?: Meter) => {
  const results = meter?.createCounter('moelian.http.server.requests', { unit: '1' });
  const active = meter?.createUpDownCounter('http.server.active_requests', { unit: '1' });
  return {
    start(event: H3Event) {
      const request = beginRequestLog(event);
      const span = trace.getSpan(context.active());
      if (span && Reflect.get(event.node.req, Symbol.for('moelian.http.span')) === span)
        request.span = span;
      const spanContext = request.span?.spanContext();
      if (spanContext && trace.isSpanContextValid(spanContext))
        setResponseHeader(event, 'X-Trace-Id', spanContext.traceId);
      // 只对真实 HTTP 请求补充业务指标；耗时和请求 span 由官方 HTTP 埋点负责。
      if (!request.span) return;
      Reflect.set(event.node.req, Symbol.for('moelian.http.result'), request);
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
          'http.route': getMatchedRoute(event),
          'app.outcome': outcome,
        });
        active?.add(-1);
      };
      event.node.res.once('close', finish);
    },
  };
};

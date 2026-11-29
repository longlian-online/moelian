import { randomUUID } from 'node:crypto';

import { isSpanContextValid } from '@opentelemetry/api';
import type { Span } from '@opentelemetry/api';
import type { RPCMetadata } from '@opentelemetry/core';
import type { H3Event } from 'h3';

import { resolveRequestRoute } from './request-route';

interface RequestLogContext {
  requestId: string;
  startedAt: number;
  businessCode?: number;
  errorLogged?: boolean;
  span?: Span;
  rpc?: RPCMetadata;
  finalizeSpan?: (aborted: boolean) => void;
  systemError?: boolean;
  exceptionRecorded?: boolean;
}

declare module 'h3' {
  interface H3EventContext {
    requestLog?: RequestLogContext;
    nuxtRoute?: string;
  }
}

export const beginRequestLog = (event: H3Event) =>
  // 在服务端生成标识，避免使用客户端传入的超长或伪造标识。
  (event.context.requestLog ??= {
    requestId: randomUUID(),
    startedAt: performance.now(),
  });

export const requestLogFields = (event: H3Event) => {
  const spanContext = event.context.requestLog?.span?.spanContext();
  return {
    request_id: event.context.requestLog?.requestId,
    method: event.method,
    // 仅记录路由模板，避免包含原始 URL、查询参数或任意未匹配路径。
    route: resolveRequestRoute(event),
    ...(spanContext && isSpanContextValid(spanContext)
      ? { trace_id: spanContext.traceId, span_id: spanContext.spanId }
      : {}),
  };
};

const sensitiveKey =
  /password|passwd|token|authorization|cookie|secret|signature|credential|^params$|^body$|^payload$/i;

const redactText = (value: string) =>
  value
    .replace(/(https?:\/\/)[^\s/@][^\s/:@]*:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/(https?:\/\/[^\s?#]+)\?\S*/gi, '$1?[REDACTED]')
    .replace(
      /((?:password|passwd|token|secret|authorization|signature)\s*[=:]\s*)(?:Bearer[ \t]+)?[^\s,;"']+/gi,
      '$1[REDACTED]',
    )
    .replace(/\b(Bearer)[ \t]+[^\s,;"']+/gi, '$1 [REDACTED]');

/** 限制元数据的嵌套深度，并过滤常见凭据字段和请求体。 */
export const sanitizeLogValue = (
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown => {
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 6) return '[Truncated]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
      stack: value.stack ? redactText(value.stack) : undefined,
    };
  }
  if (Array.isArray(value))
    return value.slice(0, 100).map((item) => sanitizeLogValue(item, depth + 1, seen));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      sensitiveKey.test(key) ? '[REDACTED]' : sanitizeLogValue(item, depth + 1, seen),
    ]),
  );
};

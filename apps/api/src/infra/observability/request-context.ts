import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

import { isSpanContextValid } from '@opentelemetry/api';
import type { Span } from '@opentelemetry/api';
import type { RPCMetadata } from '@opentelemetry/core';

export interface RequestContextData {
  readonly requestId: string;
  readonly startedAt: number;
  readonly method: string;
  route: string;
  span?: Span;
  rpc?: RPCMetadata;
  errorCode?: string;
  systemError?: boolean;
  exceptionRecorded?: boolean;
  errorLogged?: boolean;
  emptyBodyConsumed?: boolean;
  finalizeSpan?: (aborted: boolean) => void;
}

export const requestContextStorage = new AsyncLocalStorage<RequestContextData>();

export const createRequestContext = (method: string): RequestContextData => ({
  // 服务端独立生成 requestId，不信任客户端传入的任意长度或伪造头。
  requestId: randomUUID(),
  startedAt: performance.now(),
  method,
  route: 'unmatched',
});

export const getRequestContext = (): RequestContextData | undefined =>
  requestContextStorage.getStore();

export const getRequestLogFields = (): Record<string, unknown> => {
  const store = requestContextStorage.getStore();
  if (!store) return {};
  const spanContext = store.span?.spanContext();
  return {
    request_id: store.requestId,
    method: store.method,
    // 仅记录路由模板，避免包含原始 URL、查询参数或未匹配路径。
    route: store.route,
    ...(spanContext && isSpanContextValid(spanContext)
      ? { trace_id: spanContext.traceId, span_id: spanContext.spanId }
      : {}),
  };
};

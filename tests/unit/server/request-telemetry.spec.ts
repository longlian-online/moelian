import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { Socket } from 'node:net';

import { context, metrics, propagation, SpanStatusCode, trace } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace';
import {
  createApp,
  createEvent,
  createRouter,
  defineEventHandler,
  getRouterParam,
  toNodeListener,
} from 'h3';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { requestLogFields } from '~/server/lib/log-fields';
import { createRequestTelemetry, observeBusinessCode } from '~/server/lib/request-telemetry';
import { BusinessException } from '~/server/types/business_exception';

import { createHttpInstrumentation } from '../../../observability/telemetry.mjs';
import { safeTraceExporter } from '../../../observability/trace-exporter.mjs';

vi.hoisted(() => {
  // 自动初始化在模块导入时执行，必须先隔离本机的导出和采样设置。
  vi.stubEnv('OTEL_SDK_DISABLED', 'false');
  for (const signal of ['LOGS', 'TRACES', 'METRICS'])
    vi.stubEnv('OTEL_' + signal + '_EXPORTER', 'none');
  vi.stubEnv('OTEL_TRACES_SAMPLER', 'always_on');
  vi.stubEnv('OTEL_SEMCONV_STABILITY_OPT_IN', 'http');
});
afterAll(() => vi.unstubAllEnvs());

const DISALLOWED_METRIC_PATTERN = /private|request_id|trace_id|\/api\/work\/1/;

vi.mock('~/server/lib/winston', () => ({
  default: { error: vi.fn<(...args: Array<unknown>) => void>() },
}));
vi.stubGlobal('defineEventHandler', defineEventHandler);
const { defineWrappedResponseHandler } = await import('~/server/utils/handler');

let spans: InMemorySpanExporter;
let sdk: NodeSDK;
const http = createHttpInstrumentation();
let metricExporter: InMemoryMetricExporter;
let reader: PeriodicExportingMetricReader;
let processor: SimpleSpanProcessor;
const servers: Array<ReturnType<typeof createServer>> = [];

beforeEach(() => {
  spans = new InMemorySpanExporter();
  processor = new SimpleSpanProcessor({ exporter: safeTraceExporter(spans) });
  metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  reader = new PeriodicExportingMetricReader({
    exporter: metricExporter,
    exportIntervalMillis: 60000,
  });
  sdk = new NodeSDK({
    autoDetectResources: false,
    spanProcessors: [processor],
    logRecordProcessors: [],
    metricReaders: [reader],
    instrumentations: [http],
  });
  sdk.start();
  createRequire(import.meta.url)('http');
});

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
  http.disable();
  await sdk.shutdown();
  context.disable();
  trace.disable();
  propagation.disable();
  metrics.disable();
});

const serve = async (handler: ReturnType<typeof defineEventHandler>) => {
  const telemetry = createRequestTelemetry(metrics.getMeter('moelian.http'));
  const app = createApp({
    onRequest: (event) => telemetry.start(event),
    onBeforeResponse: (event, response) => observeBusinessCode(event, response.body),
  });
  const router = createRouter();
  router.get('/api/work/:id', handler);
  app.use(router.handler);
  const server = createServer(toNodeListener(app));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('未能分配端口');
  return 'http://127.0.0.1:' + address.port;
};

const exportedMetrics = async () => {
  await new Promise((resolve) => setTimeout(resolve, 10));
  await reader.forceFlush();
  return metricExporter
    .getMetrics()
    .flatMap((batch) => batch.scopeMetrics.flatMap((scope) => scope.metrics));
};

describe('HTTP 自动埋点和业务适配', () => {
  it('并发请求继承各自上游上下文，官方埋点提供父子链路、路由模板和耗时', async () => {
    const tracer = trace.getTracer('business');
    const fields: Array<ReturnType<typeof requestLogFields>> = [];
    const url = await serve(
      defineEventHandler((event) =>
        tracer.startActiveSpan('load.work', async (span) => {
          try {
            await new Promise((resolve) =>
              setTimeout(resolve, getRouterParam(event, 'id') === '1' ? 15 : 1),
            );
            fields.push(requestLogFields(event));
            return { code: 0 };
          } finally {
            span.end();
          }
        }),
      ),
    );
    const traceIds = ['12345678901234567890123456789012', 'abcdefabcdefabcdefabcdefabcdefab'];
    const responses = await Promise.all(
      traceIds.map((id, index) =>
        fetch(url + '/api/work/' + (index + 1) + '?token=private', {
          headers: { traceparent: '00-' + id + '-1234567890123456-01' },
        }),
      ),
    );
    await Promise.all(responses.map((response) => response.text()));
    expect(responses.map((response) => response.headers.get('x-trace-id'))).toEqual(traceIds);
    const data = await exportedMetrics();
    await processor.forceFlush();
    const exported = spans.getFinishedSpans();
    expect(exported).toHaveLength(4);
    for (const id of traceIds) {
      const root = exported.find(
        (span) => span.spanContext().traceId === id && span.name === 'GET /api/work/:id',
      );
      const child = exported.find(
        (span) => span.spanContext().traceId === id && span.name === 'load.work',
      );
      expect(root?.parentSpanContext?.spanId).toBe('1234567890123456');
      expect(child?.parentSpanContext?.spanId).toBe(root?.spanContext().spanId);
      expect(fields).toContainEqual(
        expect.objectContaining({ trace_id: id, span_id: root?.spanContext().spanId }),
      );
    }
    const histogram = data.find(
      (metric) => metric.descriptor.name === 'http.server.request.duration',
    );
    expect(histogram?.dataPoints[0]?.value).toMatchObject({ count: 2 });
    expect(histogram?.dataPoints[0]?.attributes['http.route']).toBe('/api/work/:id');
    expect(JSON.stringify(data)).not.toMatch(DISALLOWED_METRIC_PATTERN);
    expect(
      data.find((metric) => metric.descriptor.name === 'http.server.active_requests')?.dataPoints[0]
        ?.value,
    ).toBe(0);
  });

  it('HTTP 200 的系统异常仍标记失败，业务拒绝和参数错误不算系统故障', async () => {
    const url = await serve(
      defineWrappedResponseHandler((event) => {
        const id = getRouterParam(event, 'id');
        if (id === 'business') throw new BusinessException(10001, '业务拒绝');
        if (id === 'validation') z.string().parse(1);
        throw new Error('password=private');
      }),
    );
    for (const id of ['business', 'validation', 'system']) {
      const response = await fetch(url + '/api/work/' + id);
      expect(response.status).toBe(200);
      await response.text();
    }
    const data = await exportedMetrics();
    const exported = spans.getFinishedSpans();
    expect(exported.map((span) => span.status.code)).toEqual([
      SpanStatusCode.UNSET,
      SpanStatusCode.UNSET,
      SpanStatusCode.ERROR,
    ]);
    expect(exported[2]?.attributes['app.business_code']).toBe(50000);
    expect(exported[2]?.events).toHaveLength(1);
    expect(JSON.stringify(exported)).not.toContain('private');
    const results = data.find(
      (metric) => metric.descriptor.name === 'moelian.http.server.requests',
    );
    expect(
      results?.dataPoints.find((point) => point.attributes['app.outcome'] === 'system_error')
        ?.value,
    ).toBe(1);
  });

  it('同一上下文中的内部请求不会覆盖外层路由或重复统计', async () => {
    const url = await serve(
      defineEventHandler(() => {
        const request = new IncomingMessage(new Socket());
        request.method = 'GET';
        request.url = '/internal';
        const inner = createEvent(request, new ServerResponse(request));
        inner.context.matchedRoute = { path: '/internal', handlers: {} };
        createRequestTelemetry(metrics.getMeter('internal')).start(inner);
        observeBusinessCode(inner, { code: 50000 });
        expect(inner.context.requestLog?.span).toBeUndefined();
        return { code: 0 };
      }),
    );
    await (await fetch(url + '/api/work/1')).text();
    const data = await exportedMetrics();
    expect(spans.getFinishedSpans()).toHaveLength(1);
    expect(spans.getFinishedSpans()[0]).toMatchObject({
      name: 'GET /api/work/:id',
      status: { code: SpanStatusCode.UNSET },
    });
    const results = data.filter(
      (metric) => metric.descriptor.name === 'moelian.http.server.requests',
    );
    expect(results).toHaveLength(1);
    expect(results[0]?.dataPoints).toHaveLength(1);
    expect(results[0]?.dataPoints[0]?.value).toBe(1);
  });

  it('客户端中断时标记失败并恢复并发计数', async () => {
    let entered: (() => void) | undefined;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const url = await serve(
      defineEventHandler(
        (event) =>
          new Promise<void>((resolve) => {
            event.node.res.once('close', resolve);
            entered?.();
          }),
      ),
    );
    const controller = new AbortController();
    const response = fetch(url + '/api/work/1', { signal: controller.signal });
    await ready;
    controller.abort();
    await expect(response).rejects.toThrow(DOMException);
    const data = await exportedMetrics();
    expect(spans.getFinishedSpans()).toHaveLength(1);
    expect(spans.getFinishedSpans()[0]?.status.code).toBe(SpanStatusCode.ERROR);
    expect(spans.getFinishedSpans()[0]?.attributes['app.outcome']).toBe('aborted');
    expect(
      data.find((metric) => metric.descriptor.name === 'http.server.active_requests')?.dataPoints[0]
        ?.value,
    ).toBe(0);
    expect(
      data.find((metric) => metric.descriptor.name === 'moelian.http.server.requests')
        ?.dataPoints[0]?.attributes['app.outcome'],
    ).toBe('aborted');
  });

  it('导出前过滤查询文本、连接字符串和原始异常内容', async () => {
    const span = trace.getTracer('database').startSpan('prisma:engine:db_query');
    span.setAttributes({
      'db.statement': 'SELECT private',
      'db.connection_string': 'private',
      'db.operation.name': 'SELECT',
    });
    span.recordException(new Error('private'));
    span.end();
    await processor.forceFlush();
    const result = spans.getFinishedSpans()[0];
    expect(result?.attributes).toEqual({ 'db.operation.name': 'SELECT' });
    expect(JSON.stringify(result)).not.toContain('private');
  });
});

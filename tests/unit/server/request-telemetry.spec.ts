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
  sendRedirect,
  toNodeListener,
} from 'h3';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { requestLogFields } from '#server/lib/log-fields';
import {
  createRequestTelemetry,
  observeBusinessCode,
  syncRequestSpan,
} from '#server/lib/request-telemetry';
import { BusinessException } from '#server/types/business_exception';

import { createHttpInstrumentation } from '../../../observability/telemetry.mjs';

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

vi.mock('#server/lib/winston', () => ({
  default: { error: vi.fn<(...args: Array<unknown>) => void>() },
}));
vi.stubGlobal('defineEventHandler', defineEventHandler);
const { defineWrappedResponseHandler } = await import('#server/utils/handler');

let spans: InMemorySpanExporter;
let sdk: NodeSDK;
const http = createHttpInstrumentation();
let metricExporter: InMemoryMetricExporter;
let reader: PeriodicExportingMetricReader;
let processor: SimpleSpanProcessor;
const servers: Array<ReturnType<typeof createServer>> = [];

beforeEach(() => {
  spans = new InMemorySpanExporter();
  processor = new SimpleSpanProcessor({ exporter: spans });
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

const serveApp = async (configure: (app: ReturnType<typeof createApp>) => void) => {
  const telemetry = createRequestTelemetry(metrics.getMeter('moelian.http'));
  const app = createApp({
    onRequest: (event) => telemetry.start(event),
    onBeforeResponse: (event, response) => observeBusinessCode(event, response.body),
    onError: (_error, event) => syncRequestSpan(event),
  });
  configure(app);
  const server = createServer(toNodeListener(app));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('未能分配端口');
  return 'http://127.0.0.1:' + address.port;
};

const serve = async (handler: ReturnType<typeof defineEventHandler>) =>
  serveApp((app) => {
    const router = createRouter();
    router.get('/api/work/:id', handler);
    app.use(router.handler);
  });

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
    expect(JSON.stringify(exported.map((span) => [span.attributes, span.events]))).not.toContain(
      'private',
    );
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

  it('客户端中断时标记失败并保留路由模板、请求标识及并发计数恢复', async () => {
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
    const span = spans.getFinishedSpans()[0];
    expect(span?.name).toBe('GET /api/work/:id');
    expect(span?.status.code).toBe(SpanStatusCode.ERROR);
    expect(span?.attributes['http.route']).toBe('/api/work/:id');
    expect(span?.attributes['app.outcome']).toBe('aborted');
    expect(span?.attributes['request_id']).toEqual(expect.any(String));
    const histogram = data.find(
      (metric) => metric.descriptor.name === 'http.server.request.duration',
    );
    expect(histogram?.dataPoints[0]?.attributes['http.route']).toBe('/api/work/:id');
    expect(
      data.find((metric) => metric.descriptor.name === 'http.server.active_requests')?.dataPoints[0]
        ?.value,
    ).toBe(0);
    expect(
      data.find((metric) => metric.descriptor.name === 'moelian.http.server.requests')
        ?.dataPoints[0]?.attributes['app.outcome'],
    ).toBe('aborted');
  });

  it('未匹配路由走 H3 错误分支时不返回空路由且不标为系统错误', async () => {
    const url = await serve(defineEventHandler(() => ({ code: 0 })));
    const response = await fetch(url + '/api/missing/endpoint', { method: 'POST' });
    expect(response.status).toBe(404);
    await response.text();
    const data = await exportedMetrics();
    await processor.forceFlush();
    const span = spans.getFinishedSpans()[0];
    expect(span?.name).toBe('POST unmatched');
    expect(span?.attributes['http.route']).toBe('unmatched');
    expect(span?.attributes['app.outcome']).toBe('client_error');
    expect(span?.status.code).toBe(SpanStatusCode.UNSET);
    const histogram = data.find(
      (metric) => metric.descriptor.name === 'http.server.request.duration',
    );
    expect(histogram?.dataPoints[0]?.attributes['http.route']).toBe('unmatched');
  });

  it('重定向与直接结束响应绕过 beforeResponse 时仍写入低基数路由', async () => {
    const url = await serveApp((app) => {
      app.use(
        defineEventHandler((event) => {
          if (event.path === '/') return sendRedirect(event, '/manga', 301);
          if (event.path.startsWith('/_nuxt/')) {
            event.node.res.statusCode = 200;
            event.node.res.end('ok');
            return undefined;
          }
          return 'fallback';
        }),
      );
    });
    const redirectRes = await fetch(url + '/', { redirect: 'manual' });
    expect(redirectRes.status).toBe(301);
    const assetRes = await fetch(url + '/_nuxt/entry.abc.js');
    expect(assetRes.status).toBe(200);
    await assetRes.text();
    await processor.forceFlush();
    const exported = spans.getFinishedSpans();
    expect(exported.map((item) => item.name)).toEqual(['GET /', 'GET /_nuxt/**']);
    expect(exported.map((item) => item.attributes['http.route'])).toEqual(['/', '/_nuxt/**']);
  });

  it('Nuxt SSR 通配路由替换为真实页面模板或 unmatched，CSR 路径安全归并', async () => {
    const url = await serveApp((app) => {
      const router = createRouter();
      router.get(
        '/**',
        defineEventHandler((event) => {
          if (event.path.startsWith('/manga/')) event.context.nuxtRoute = '/manga/:id()';
          else if (event.path.startsWith('/missing')) event.context.nuxtRoute = 'unmatched';
          return '<html></html>';
        }),
      );
      app.use(router.handler);
    });
    for (const path of ['/manga/42?from=list', '/missing', '/login', '/admin/works/99?secret=1']) {
      const res = await fetch(url + path);
      await res.text();
    }
    const data = await exportedMetrics();
    await processor.forceFlush();
    const exported = spans.getFinishedSpans();
    expect(exported.map((item) => item.name)).toEqual([
      'GET /manga/:id',
      'GET unmatched',
      'GET /login',
      'GET /admin/**',
    ]);
    expect(exported.map((item) => item.attributes['http.route'])).toEqual([
      '/manga/:id',
      'unmatched',
      '/login',
      '/admin/**',
    ]);
    const results = data.find(
      (metric) => metric.descriptor.name === 'moelian.http.server.requests',
    );
    expect(results?.dataPoints.map((point) => point.attributes['http.route']).toSorted()).toEqual([
      '/admin/**',
      '/login',
      '/manga/:id',
      'unmatched',
    ]);
  });

  it('运行环境包装原始 req 对象（如 EdgeOne Pages）时仍能认领外层 HTTP span 并隔离内部请求', async () => {
    const telemetry = createRequestTelemetry(metrics.getMeter('moelian.wrapped'));
    const app = createApp({
      onRequest: (event) => telemetry.start(event),
      onBeforeResponse: (event, response) => observeBusinessCode(event, response.body),
    });
    const router = createRouter();
    router.post(
      '/api/web/analytics',
      defineEventHandler(() => {
        const innerReq = new IncomingMessage(new Socket());
        innerReq.method = 'GET';
        innerReq.url = '/internal';
        const inner = createEvent(innerReq, new ServerResponse(innerReq));
        inner.context.matchedRoute = { path: '/internal', handlers: {} };
        telemetry.start(inner);
        observeBusinessCode(inner, { code: 50000 });
        expect(inner.context.requestLog?.span).toBeUndefined();
        return { code: 0 };
      }),
    );
    app.use(router.handler);
    const h3Listener = toNodeListener(app);
    // 模拟 EdgeOne Pages 适配器：外层 Node req 经转换后以新 IncomingMessage 传入 Nitro。
    const server = createServer((outerReq, outerRes) => {
      const wrappedReq = new IncomingMessage(new Socket());
      wrappedReq.method = outerReq.method;
      wrappedReq.url = outerReq.url;
      wrappedReq.headers = outerReq.headers;
      h3Listener(wrappedReq, outerRes);
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('未能分配端口');
    const res = await fetch(`http://127.0.0.1:${address.port}/api/web/analytics`, {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    await res.text();
    await processor.forceFlush();
    const span = spans.getFinishedSpans()[0];
    expect(span?.name).toBe('POST /api/web/analytics');
    expect(span?.attributes['http.route']).toBe('/api/web/analytics');
    expect(span?.attributes['request_id']).toEqual(expect.any(String));
    expect(span?.attributes['app.outcome']).toBe('success');
    expect(span?.status.code).toBe(SpanStatusCode.UNSET);
  });

  it('未进入 Nitro 请求钩子就结束的 HTTP 请求仍兜底标记为 unmatched', async () => {
    const server = createServer((_req, res) => {
      res.statusCode = 400;
      res.end('bad');
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('未能分配端口');
    const res = await fetch(`http://127.0.0.1:${address.port}/raw-early`, { method: 'POST' });
    await res.text();
    await processor.forceFlush();
    const span = spans.getFinishedSpans()[0];
    expect(span?.name).toBe('POST unmatched');
    expect(span?.attributes['http.route']).toBe('unmatched');
  });
});

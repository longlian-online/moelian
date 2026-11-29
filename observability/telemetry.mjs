import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

import { metrics, SpanStatusCode, trace } from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node';
import {
  resourceAttributesEnvDetector,
  resourceFromAttributes,
  serviceNameEnvDetector,
} from '@opentelemetry/resources';
import { BatchLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { ConsoleMetricExporter, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { BatchSpanProcessor, ConsoleSpanExporter } from '@opentelemetry/sdk-trace';
import { PrismaInstrumentation } from '@prisma/instrumentation';

import { safeTraceExporter } from './trace-exporter.mjs';

const stateKey = Symbol.for('moelian.otel.telemetry');
const batchOptions = {
  maxQueueSize: 2048,
  maxExportBatchSize: 256,
  scheduledDelayMillis: 1000,
  exportTimeoutMillis: 5000,
};

const mode = (signal) => {
  const rawMode = process.env['OTEL_' + signal + '_EXPORTER'];
  const value = rawMode && rawMode.length > 0 ? rawMode : 'none';
  if (value === 'otlp') {
    // SDK 遇到无效环境地址会回退到 localhost；在此禁用该信号，避免发往错误目标。
    const signalEndpoint = process.env['OTEL_EXPORTER_OTLP_' + signal + '_ENDPOINT']?.trim();
    const endpoint =
      signalEndpoint && signalEndpoint.length > 0
        ? signalEndpoint
        : process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
    try {
      const url = new URL(endpoint);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error();
    } catch {
      // 地址可能包含凭据，不将原值或解析异常写入日志。
      process.stderr.write('[otel] ' + signal + ' 导出地址缺失或无效，跳过远程导出\n');
      return 'none';
    }
  }
  return value;
};

export const createHttpInstrumentation = () => {
  process.env.OTEL_SEMCONV_STABILITY_OPT_IN ??= 'http';
  return new HttpInstrumentation({
    enabled: false,
    disableOutgoingRequestInstrumentation: true,
    requestHook(span, request) {
      // 标识真实网络请求，避免 SSR 内部调用改写外层请求的 span。
      request[Symbol.for('moelian.http.span')] = span;
    },
    applyCustomAttributesOnSpan(span, request, response) {
      // 在 span 结束前兜底同步路由模板与状态，覆盖绕过 beforeResponse 的错误、重定向、静态资源与中断请求。
      const result = Reflect.get(request, Symbol.for('moelian.http.result'));
      const aborted = !response.writableFinished;
      if (typeof result?.finalizeSpan === 'function') {
        result.finalizeSpan(aborted);
      } else {
        const method = request.method ?? 'HTTP';
        span.updateName(`${method} unmatched`);
        span.setAttribute('http.route', 'unmatched');
        if (aborted) span.setAttribute('app.outcome', 'aborted');
      }
      if (result?.systemError || aborted) span.setStatus({ code: SpanStatusCode.ERROR });
    },
  });
};

export const initializeTelemetry = () => {
  if (process.env.OTEL_SDK_DISABLED === 'true') return {};
  if (globalThis[stateKey]) return globalThis[stateKey];
  const logsMode = mode('LOGS'),
    tracesMode = mode('TRACES'),
    metricsMode = mode('METRICS');
  const tracesEnabled = ['otlp', 'console'].includes(tracesMode);
  const metricsEnabled = ['otlp', 'console'].includes(metricsMode);
  if (logsMode !== 'otlp' && !tracesEnabled && !metricsEnabled) return {};
  const logRecordProcessors =
    logsMode === 'otlp'
      ? [
          new BatchLogRecordProcessor({
            exporter: new OTLPLogExporter({ timeoutMillis: 3000 }),
            ...batchOptions,
          }),
        ]
      : [];
  const spanProcessors = tracesEnabled
    ? [
        new BatchSpanProcessor({
          exporter: safeTraceExporter(
            tracesMode === 'console'
              ? new ConsoleSpanExporter()
              : new OTLPTraceExporter({ timeoutMillis: 3000 }),
          ),
          ...batchOptions,
        }),
      ]
    : [];
  const rawInterval = process.env.OTEL_METRIC_EXPORT_INTERVAL;
  const configuredInterval = Number(rawInterval && rawInterval.length > 0 ? rawInterval : 10000);
  const interval = Number.isFinite(configuredInterval) ? Math.max(1000, configuredInterval) : 10000;
  const metricReaders = metricsEnabled
    ? [
        new PeriodicExportingMetricReader({
          exporter:
            metricsMode === 'console'
              ? new ConsoleMetricExporter()
              : new OTLPMetricExporter({ timeoutMillis: 3000 }),
          exportIntervalMillis: interval,
          exportTimeoutMillis: Math.min(5000, interval),
        }),
      ]
    : [];
  const instrumentations = [
    ...(tracesEnabled || metricsEnabled ? [createHttpInstrumentation()] : []),
    ...(tracesEnabled ? [new PrismaInstrumentation({ enabled: false })] : []),
    ...(metricsEnabled ? [new RuntimeNodeInstrumentation({ enabled: false })] : []),
  ];
  const sdk = new NodeSDK({
    autoDetectResources: false,
    // 多副本必须区分实例，避免进程指标混合；部署平台可通过资源属性覆盖。
    resource: resourceFromAttributes({
      'service.name': 'moelian',
      'service.instance.id': randomUUID(),
      ...resourceAttributesEnvDetector.detect().attributes,
      ...serviceNameEnvDetector.detect().attributes,
    }),
    textMapPropagator: new W3CTraceContextPropagator(),
    logRecordProcessors,
    spanProcessors,
    metricReaders,
    instrumentations,
  });
  // 显式 reader 已负责导出，禁止 SDK 再从环境变量创建备用 reader。
  const previous = process.env.OTEL_METRICS_EXPORTER;
  try {
    process.env.OTEL_METRICS_EXPORTER = 'none';
    sdk.start();
    // 仅加载内置模块；使用 Node 的绝对路径，避开 Nitro 对 import.meta.url 的改写。
    const require = createRequire(process.execPath);
    void [require('node:http'), require('node:https')];
  } finally {
    if (previous === undefined) delete process.env.OTEL_METRICS_EXPORTER;
    else process.env.OTEL_METRICS_EXPORTER = previous;
  }
  const meter = metricsEnabled ? metrics.getMeter('moelian.process') : undefined;
  // 运行时插件不提供 RSS 和进程 CPU，仅补充这两项内置读数。
  meter
    ?.createObservableGauge('process.memory.usage', { unit: 'By' })
    .addCallback((result) => result.observe(process.memoryUsage.rss()));
  meter?.createObservableCounter('process.cpu.time', { unit: 's' }).addCallback((result) => {
    const cpu = process.cpuUsage();
    result.observe(cpu.user / 1e6, { 'cpu.mode': 'user' });
    result.observe(cpu.system / 1e6, { 'cpu.mode': 'system' });
  });
  return (globalThis[stateKey] = {
    sdk,
    instrumentations,
    tracesEnabled,
    metricsEnabled,
    tracer: tracesEnabled ? trace.getTracer('moelian') : undefined,
    meter,
    flushables: [...logRecordProcessors, ...spanProcessors, ...metricReaders],
  });
};

export const flushTelemetry = async () => {
  await Promise.allSettled(
    (globalThis[stateKey]?.flushables ?? []).map((item) => item.forceFlush()),
  );
};

export const shutdownTelemetry = async () => {
  const state = globalThis[stateKey];
  if (!state) return;
  state.shutdown ??= (async () => {
    await flushTelemetry();
    state.instrumentations.forEach((instrumentation) => instrumentation.disable());
    await state.sdk.shutdown().catch(() => process.stderr.write('[otel] 关闭时未能完成遥测刷新\n'));
  })();
  await state.shutdown;
};

initializeTelemetry();

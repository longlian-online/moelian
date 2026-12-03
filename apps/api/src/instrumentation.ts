import { randomUUID } from 'node:crypto';
import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';

import { metrics, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Meter, Span, Tracer } from '@opentelemetry/api';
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

const STATE_KEY = Symbol.for('moelian.api.otel.telemetry');
export const HTTP_SERVER_SPAN_KEY = Symbol.for('moelian.api.http.serverSpan');
export const HTTP_SPAN_RESULT_KEY = Symbol.for('moelian.api.http.result');

export interface HttpSpanResultHandle {
  finalizeSpan?: (aborted: boolean) => void;
  systemError?: boolean;
}

interface FlushableProcessor {
  forceFlush(): Promise<void>;
}

interface ManagedInstrumentation {
  disable(): void;
}

export interface TelemetryState {
  sdk?: NodeSDK;
  instrumentations?: ReadonlyArray<ManagedInstrumentation>;
  logsEnabled?: boolean;
  tracesEnabled?: boolean;
  metricsEnabled?: boolean;
  tracer?: Tracer;
  meter?: Meter;
  flushables?: ReadonlyArray<FlushableProcessor>;
  shutdown?: Promise<void>;
}

const BATCH_OPTIONS = {
  maxQueueSize: 2048,
  maxExportBatchSize: 256,
  scheduledDelayMillis: 1000,
  exportTimeoutMillis: 5000,
};

const resolveExporterMode = (signal: 'LOGS' | 'TRACES' | 'METRICS'): string => {
  const rawMode = process.env[`OTEL_${signal}_EXPORTER`];
  const value = rawMode && rawMode.length > 0 ? rawMode : 'none';
  if (value === 'otlp') {
    // SDK 遇到无效环境地址会回退到 localhost；在此禁用该信号，避免发往错误目标。
    const signalEndpoint = process.env[`OTEL_EXPORTER_OTLP_${signal}_ENDPOINT`]?.trim();
    const endpoint =
      signalEndpoint && signalEndpoint.length > 0
        ? signalEndpoint
        : process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
    try {
      if (!endpoint) {
        throw new Error('missing endpoint');
      }
      const url = new URL(endpoint);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('invalid protocol');
      }
    } catch {
      // 地址可能包含凭据，不将原值或解析异常写入日志。
      process.stderr.write(`[otel] ${signal} 导出地址缺失或无效，跳过远程导出\n`);
      return 'none';
    }
  }
  return value;
};

const isSpanResultHandle = (value: unknown): value is HttpSpanResultHandle =>
  typeof value === 'object' && value !== null;

const createHttpInstrumentation = (): HttpInstrumentation => {
  process.env.OTEL_SEMCONV_STABILITY_OPT_IN ??= 'http';
  return new HttpInstrumentation({
    enabled: false,
    disableOutgoingRequestInstrumentation: true,
    requestHook(span: Span) {
      Reflect.set(span, HTTP_SERVER_SPAN_KEY, true);
    },
    applyCustomAttributesOnSpan(
      span: Span,
      request: IncomingMessage | ClientRequest,
      response: IncomingMessage | ServerResponse,
    ) {
      const rawResult: unknown = Reflect.get(span, HTTP_SPAN_RESULT_KEY);
      const result = isSpanResultHandle(rawResult) ? rawResult : undefined;
      const aborted = 'writableFinished' in response ? !response.writableFinished : false;
      if (typeof result?.finalizeSpan === 'function') {
        result.finalizeSpan(aborted);
      } else {
        const method = request.method ?? 'HTTP';
        span.updateName(`${method} unmatched`);
        span.setAttribute('http.route', 'unmatched');
        if (aborted) {
          span.setAttribute('app.outcome', 'aborted');
        }
      }
      if (result?.systemError || aborted) {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
    },
  });
};

const isTelemetryState = (value: unknown): value is TelemetryState =>
  typeof value === 'object' && value !== null;

const getGlobalState = (): TelemetryState | undefined => {
  const existing: unknown = Reflect.get(globalThis, STATE_KEY);
  return isTelemetryState(existing) ? existing : undefined;
};

export const getTelemetryState = (): TelemetryState => getGlobalState() ?? {};

export const initializeTelemetry = (): TelemetryState => {
  if (process.env.OTEL_SDK_DISABLED === 'true') return {};
  const existing = getGlobalState();
  if (existing) return existing;

  const logsMode = resolveExporterMode('LOGS');
  const tracesMode = resolveExporterMode('TRACES');
  const metricsMode = resolveExporterMode('METRICS');
  const tracesEnabled = tracesMode === 'otlp' || tracesMode === 'console';
  const metricsEnabled = metricsMode === 'otlp' || metricsMode === 'console';
  if (logsMode !== 'otlp' && !tracesEnabled && !metricsEnabled) return {};

  const logRecordProcessors =
    logsMode === 'otlp'
      ? [
          new BatchLogRecordProcessor({
            exporter: new OTLPLogExporter({ timeoutMillis: 3000 }),
            ...BATCH_OPTIONS,
          }),
        ]
      : [];

  const spanProcessors = tracesEnabled
    ? [
        new BatchSpanProcessor({
          exporter:
            tracesMode === 'console'
              ? new ConsoleSpanExporter()
              : new OTLPTraceExporter({ timeoutMillis: 3000 }),
          ...BATCH_OPTIONS,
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
      'service.name': 'moelian-api',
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
  const previousMetricsExporter = process.env.OTEL_METRICS_EXPORTER;
  try {
    process.env.OTEL_METRICS_EXPORTER = 'none';
    sdk.start();
    const requireBuiltin = createRequire(process.execPath);
    void [requireBuiltin('node:http'), requireBuiltin('node:https')];
  } finally {
    if (previousMetricsExporter === undefined) {
      delete process.env.OTEL_METRICS_EXPORTER;
    } else {
      process.env.OTEL_METRICS_EXPORTER = previousMetricsExporter;
    }
  }

  const meter = metricsEnabled ? metrics.getMeter('moelian.api.process') : undefined;
  meter
    ?.createObservableGauge('process.memory.usage', { unit: 'By' })
    .addCallback((result) => result.observe(process.memoryUsage.rss()));
  meter?.createObservableCounter('process.cpu.time', { unit: 's' }).addCallback((result) => {
    const cpu = process.cpuUsage();
    result.observe(cpu.user / 1e6, { 'cpu.mode': 'user' });
    result.observe(cpu.system / 1e6, { 'cpu.mode': 'system' });
  });

  const state: TelemetryState = {
    sdk,
    instrumentations,
    logsEnabled: logsMode === 'otlp',
    tracesEnabled,
    metricsEnabled,
    tracer: tracesEnabled ? trace.getTracer('moelian-api') : undefined,
    meter,
    flushables: [...logRecordProcessors, ...spanProcessors, ...metricReaders],
  };
  Reflect.set(globalThis, STATE_KEY, state);
  return state;
};

export const flushTelemetry = async (): Promise<void> => {
  await Promise.allSettled((getGlobalState()?.flushables ?? []).map((item) => item.forceFlush()));
};

export const shutdownTelemetry = async (): Promise<void> => {
  const state = getGlobalState();
  if (!state?.sdk) return;
  const sdk = state.sdk;
  state.shutdown ??= (async () => {
    await flushTelemetry();
    for (const instrumentation of state.instrumentations ?? []) {
      instrumentation.disable();
    }
    await sdk.shutdown().catch(() => {
      process.stderr.write('[otel] 关闭时未能完成遥测刷新\n');
    });
  })();
  await state.shutdown;
};

initializeTelemetry();

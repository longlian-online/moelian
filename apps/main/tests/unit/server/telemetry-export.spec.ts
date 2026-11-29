import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

const execute = promisify(execFile);
const MAIN_DIR = fileURLToPath(new URL('../../..', import.meta.url));
const UUID_PATTERN = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/;
const DB_CLIENT_MODULE_URL = new URL('../../../../../packages/db/src/client.ts', import.meta.url)
  .href;
const hasBytes = (buffer: Buffer, marker: string) => buffer.includes(Buffer.from(marker));
const script = `
import { initializeTelemetry, flushTelemetry, shutdownTelemetry } from './observability/telemetry.mjs';
const state = initializeTelemetry();
const tracer = state.tracer;
const meter = state.meter;
if (process.env.OTEL_LOGS_EXPORTER === 'otlp' && state.sdk) {
  const { logs } = await import('@opentelemetry/api');
  logs.getLogger('local-test').emit({ body: 'local.log', severityNumber: 9 });
}
meter?.createCounter('local.request.count').add(1);
meter?.createHistogram('local.request.duration', { unit: 's' }).record(0.05);
const span = tracer?.startSpan('local.request');
span?.setAttribute('db.query.text', 'SELECT smoke-sql');
span?.end();
if (tracer && process.env.SMOKE_PRISMA === 'true') {
  const { createPrismaClient } = await import(${JSON.stringify(DB_CLIENT_MODULE_URL)});
  const client = createPrismaClient({
    connectionString: 'postgresql://smoke:smoke@127.0.0.1:1/smoke?connect_timeout=1',
  });
  await tracer.startActiveSpan('local.prisma', async (parent) => {
    try { await client.user.findMany({ take: 1 }); } catch { /* 本地不可达地址仅用于验证真实 Client 埋点。 */ }
    finally { await client.$disconnect(); parent.end(); }
  });
}
global.gc?.();
await new Promise((resolve) => setTimeout(resolve, 150));
await flushTelemetry();
await shutdownTelemetry();
await shutdownTelemetry();
`;

const collect = async (env: Record<string, string>) => {
  const requests: Array<{ path: string; type: string; authorization?: string; body: Buffer }> = [];
  const server = createServer((req, res) => {
    void (async () => {
      const chunks: Array<Buffer> = [];
      for await (const chunk of req) {
        const part: unknown = chunk;
        chunks.push(Buffer.isBuffer(part) ? part : Buffer.from(String(part)));
      }
      requests.push({
        path: req.url ?? '',
        type: req.headers['content-type'] ?? '',
        authorization: req.headers.authorization,
        body: Buffer.concat(chunks),
      });
      res.writeHead(200, { 'content-type': 'application/x-protobuf' }).end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('未能分配端口');
    // 隔离开发者本机的遥测配置，测试只访问本地模拟接收器。
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith('OTEL_')),
    );
    await execute(process.execPath, ['--expose-gc', '--input-type=module', '-e', script], {
      cwd: MAIN_DIR,
      env: {
        ...inherited,
        OTEL_SERVICE_NAME: 'moelian-local',
        OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment=test,service.version=local-version',
        OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${address.port}`,
        OTEL_TRACES_SAMPLER: 'always_on',
        ...env,
      },
      timeout: 15000,
    });
    return requests;
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};

describe('本地链路和指标导出', () => {
  it('无效 OTLP 地址关闭导出，不回退 localhost，也不打印地址中的凭据', async () => {
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith('OTEL_')),
    );
    for (const endpoint of ['http://[local-private', 'ftp://local-private', '   ']) {
      const result = await execute(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
import { initializeTelemetry, shutdownTelemetry } from './observability/telemetry.mjs';
console.log(Boolean(initializeTelemetry().sdk));
await shutdownTelemetry();
`,
        ],
        {
          cwd: MAIN_DIR,
          env: {
            ...inherited,
            OTEL_LOGS_EXPORTER: 'otlp',
            OTEL_TRACES_EXPORTER: 'otlp',
            OTEL_METRICS_EXPORTER: 'otlp',
            OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
          },
          timeout: 15000,
        },
      );
      expect(result.stdout.trim()).toBe('false');
      expect(result.stderr).toContain('导出地址缺失或无效');
      expect(result.stderr).not.toContain('local-private');
    }
  }, 20000);

  it('不同进程的实例标识不同，同进程三种信号共享标识且允许显式覆盖', async () => {
    const env = {
      OTEL_LOGS_EXPORTER: 'otlp',
      OTEL_TRACES_EXPORTER: 'otlp',
      OTEL_METRICS_EXPORTER: 'otlp',
    };
    const ids: Array<string> = [];
    for (let index = 0; index < 2; index++) {
      const requests = await collect(env);
      const instances = new Set(
        requests.map((request) => {
          expect(request.body.includes(Buffer.from('service.instance.id'))).toBe(true);
          return request.body.toString('utf8').match(UUID_PATTERN)?.[0];
        }),
      );
      expect(instances.size).toBe(1);
      const id = [...instances][0];
      expect(id).toBeTruthy();
      if (!id) throw new Error('未导出实例标识');
      ids.push(id);
    }
    expect(new Set(ids).size).toBe(2);
    const requests = await collect({
      ...env,
      OTEL_RESOURCE_ATTRIBUTES: 'service.instance.id=local-pod-1',
    });
    for (const request of requests)
      expect(request.body.includes(Buffer.from('local-pod-1'))).toBe(true);
  }, 20000);

  it('通用 Bearer 鉴权对三种信号生效，并支持编码空格及专用覆盖', async () => {
    for (const header of [
      'Authorization=Bearer local-test-token',
      'Authorization=Bearer%20local-test-token',
    ]) {
      const requests = await collect({
        OTEL_LOGS_EXPORTER: 'otlp',
        OTEL_TRACES_EXPORTER: 'otlp',
        OTEL_METRICS_EXPORTER: 'otlp',
        OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
        OTEL_EXPORTER_OTLP_HEADERS: header,
        OTEL_EXPORTER_OTLP_METRICS_HEADERS: 'Authorization=Bearer%20local-metrics-token',
      });
      expect(new Set(requests.map((request) => request.path))).toEqual(
        new Set(['/v1/logs', '/v1/traces', '/v1/metrics']),
      );
      for (const request of requests) {
        expect(request.authorization).toBe(
          request.path === '/v1/metrics' ? 'Bearer local-metrics-token' : 'Bearer local-test-token',
        );
        expect(request.body.includes(Buffer.from('local-test-token'))).toBe(false);
        expect(request.body.includes(Buffer.from('local-metrics-token'))).toBe(false);
        expect(request.body.includes(Buffer.from('deployment.environment'))).toBe(true);
      }
    }
  }, 20000);
  it('日志关闭时独立导出链路、Prisma Client 子 span 和运行时指标', async () => {
    const requests = await collect({
      OTEL_LOGS_EXPORTER: 'none',
      OTEL_TRACES_EXPORTER: 'otlp',
      OTEL_METRICS_EXPORTER: 'otlp',
      SMOKE_PRISMA: 'true',
    });
    expect(requests.every((request) => request.type === 'application/x-protobuf')).toBe(true);
    expect(requests.some((request) => request.path === '/v1/logs')).toBe(false);
    const traces = Buffer.concat(
      requests.filter((request) => request.path === '/v1/traces').map((request) => request.body),
    );
    const metrics = Buffer.concat(
      requests.filter((request) => request.path === '/v1/metrics').map((request) => request.body),
    );
    for (const marker of [
      'local.request',
      'local.prisma',
      'prisma:client:operation',
      'local-version',
    ]) {
      expect({ marker, present: hasBytes(traces, marker) }).toEqual({ marker, present: true });
    }
    // 链路导出不再过滤属性，SQL 文本原样保留。
    expect(hasBytes(traces, 'SELECT smoke-sql')).toBe(true);
    for (const marker of [
      'local.request.count',
      'local.request.duration',
      'process.memory.usage',
      'v8js.memory.heap.used',
      'process.cpu.time',
      'nodejs.eventloop.delay.p99',
      'nodejs.eventloop.utilization',
      'v8js.gc.duration',
    ]) {
      expect({ marker, present: hasBytes(metrics, marker) }).toEqual({ marker, present: true });
    }
  }, 20000);

  it('仅启用指标时不会发送 traces，SDK 总开关关闭后不发送任何信号', async () => {
    const requests = await collect({
      OTEL_LOGS_EXPORTER: 'none',
      OTEL_TRACES_EXPORTER: 'none',
      OTEL_METRICS_EXPORTER: 'otlp',
    });
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((request) => request.path === '/v1/metrics')).toBe(true);
    expect(
      await collect({
        OTEL_SDK_DISABLED: 'true',
        OTEL_LOGS_EXPORTER: 'otlp',
        OTEL_TRACES_EXPORTER: 'otlp',
        OTEL_METRICS_EXPORTER: 'otlp',
      }),
    ).toHaveLength(0);
  }, 20000);

  it('控制台模式无需接收端，直接输出链路及运行时指标', async () => {
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith('OTEL_')),
    );
    const result = await execute(
      process.execPath,
      ['--expose-gc', '--input-type=module', '-e', script],
      {
        cwd: MAIN_DIR,
        env: {
          ...inherited,
          OTEL_LOGS_EXPORTER: 'none',
          OTEL_TRACES_EXPORTER: 'console',
          OTEL_METRICS_EXPORTER: 'console',
        },
        timeout: 15000,
      },
    );
    expect(result.stdout).toContain('local.request');
    expect(result.stdout).toContain('process.memory.usage');
  });
});

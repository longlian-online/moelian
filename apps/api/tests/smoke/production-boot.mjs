import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { EXPECTED_OPERATIONS } from '@moelian/contracts/testing';

// 在 pnpm run build:api 后运行：验证 tsdown 产物在原生 Node 26 中预加载 OTel 启动与 DI 正常。
const API_DIR = fileURLToPath(new URL('../..', import.meta.url));
const exported = [];
const inherited = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('OTEL_')),
);

const collector = createServer((req, res) => {
  void (async () => {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    exported.push({ path: req.url, body: Buffer.concat(chunks) });
    res.writeHead(200, { 'content-type': 'application/x-protobuf' }).end();
  })();
});
collector.listen(0, '127.0.0.1');
await once(collector, 'listening');

const allocatePort = async () => {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise((resolve) => socket.close(resolve));
  return port;
};

const runCase = async ({ docsEnabled, otlp }) => {
  const start = exported.length;
  const port = await allocatePort();
  const collectorAddress = collector.address();
  const collectorPort =
    typeof collectorAddress === 'object' && collectorAddress ? collectorAddress.port : 0;

  const child = spawn(
    process.execPath,
    ['--import', './dist/instrumentation.mjs', './dist/main.mjs'],
    {
      cwd: API_DIR,
      windowsHide: true,
      env: {
        ...inherited,
        MOELIAN_SKIP_DOTENV: 'true',
        NODE_ENV: 'production',
        API_HOST: '127.0.0.1',
        API_PORT: String(port),
        API_TRUST_PROXY: 'loopback',
        DATABASE_URL: 'postgresql://smoke:smoke@127.0.0.1:1/smoke',
        REDIS_URL: 'redis://127.0.0.1:1',
        JWT_SECRET: 'production-smoke-jwt-secret-at-least-32-characters',
        DOCS_ENABLED: docsEnabled ? 'true' : 'false',
        CRON_ENABLED: 'false',
        OTEL_SDK_DISABLED: 'false',
        OTEL_LOGS_EXPORTER: otlp ? 'otlp' : 'none',
        OTEL_TRACES_EXPORTER: otlp ? 'otlp' : 'none',
        OTEL_METRICS_EXPORTER: otlp ? 'otlp' : 'none',
        OTEL_TRACES_SAMPLER: 'always_on',
        OTEL_METRIC_EXPORT_INTERVAL: '1000',
        OTEL_SERVICE_NAME: 'moelian-api-smoke',
        OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment=test',
        OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: 'none',
        OTEL_EXPORTER_OTLP_TRACES_COMPRESSION: 'none',
        OTEL_EXPORTER_OTLP_METRICS_COMPRESSION: 'none',
        OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${collectorPort}/v1/logs`,
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `http://127.0.0.1:${collectorPort}/v1/traces`,
        OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `http://127.0.0.1:${collectorPort}/v1/metrics`,
      },
    },
  );

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  const exited = once(child, 'exit');

  try {
    for (let attempt = 0; !stdout.includes('"api.started"') && attempt < 300; attempt++) {
      assert.equal(child.exitCode, null, `生产构建服务提前退出：${stderr}`);
      await delay(100);
    }
    assert.ok(stdout.includes('"api.started"'), `服务未就绪：\nstdout=${stdout}\nstderr=${stderr}`);

    const healthRes = await fetch(`http://127.0.0.1:${port}/healthz?token=smoke-secret-value`, {
      headers: { 'X-Request-Id': 'forged' },
    });
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.status, 'ok');
    const requestId = healthRes.headers.get('x-request-id');
    const traceId = healthRes.headers.get('x-trace-id');
    assert.ok(requestId && requestId !== 'forged', '必须生成独立 X-Request-Id');

    const openapiRes = await fetch(`http://127.0.0.1:${port}/openapi.json`);
    const docsRes = await fetch(`http://127.0.0.1:${port}/docs`);
    if (docsEnabled) {
      assert.equal(openapiRes.status, 200);
      const spec = await openapiRes.json();
      assert.equal(spec.openapi, '3.1.0');
      const opCount = Object.values(spec.paths ?? {}).reduce(
        (sum, methods) => sum + Object.keys(methods).length,
        0,
      );
      assert.equal(opCount, EXPECTED_OPERATIONS.length);
      for (const [path, method] of EXPECTED_OPERATIONS) {
        assert.ok(spec.paths[path]?.[method], method + ' ' + path);
      }
      assert.equal(docsRes.status, 200);
      const html = await docsRes.text();
      assert.ok(html.toLowerCase().includes('scalar'), 'Scalar 文档页应渲染成功');
    } else {
      assert.equal(openapiRes.status, 404);
      assert.equal(docsRes.status, 404);
      await openapiRes.text();
      await docsRes.text();
    }

    for (let attempt = 0; attempt < 50 && !stdout.includes(requestId); attempt++) {
      await delay(20);
    }

    const records = stdout
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line));
    const summary = records.find(
      (record) => record.request_id === requestId && record.event === 'http.request.completed',
    );
    assert.ok(summary, 'stdout 应记录 http.request.completed 结构化日志');
    assert.equal(summary.status_code, 200);
    assert.ok(!stdout.includes('smoke-secret-value'), '查询参数中的敏感凭据不得出现在日志中');

    if (otlp) {
      assert.ok(traceId, '开启 OTel 追踪时响应头应包含 X-Trace-Id');
      assert.equal(summary.trace_id, traceId, '结构化日志应关联 trace_id');
      for (let attempt = 0; attempt < 60; attempt++) {
        const recent = exported.slice(start);
        const hasTrace = recent.some(
          (entry) =>
            entry.path === '/v1/traces' && entry.body.includes(Buffer.from(traceId, 'hex')),
        );
        const hasMetrics = recent.some(
          (entry) =>
            entry.path === '/v1/metrics' &&
            entry.body.includes(Buffer.from('moelian.http.server.requests')),
        );
        const hasLogs = recent.some(
          (entry) => entry.path === '/v1/logs' && entry.body.includes(Buffer.from(requestId)),
        );
        if (hasTrace && hasMetrics && hasLogs) break;
        await delay(100);
      }
      const recent = exported.slice(start);
      assert.ok(
        recent.some(
          (entry) =>
            entry.path === '/v1/traces' && entry.body.includes(Buffer.from(traceId, 'hex')),
        ),
        'OTLP 链路未导出',
      );
      assert.ok(
        recent.some(
          (entry) =>
            entry.path === '/v1/metrics' &&
            entry.body.includes(Buffer.from('moelian.http.server.requests')),
        ),
        'OTLP 指标 moelian.http.server.requests 未导出',
      );
      assert.ok(
        recent.some(
          (entry) => entry.path === '/v1/logs' && entry.body.includes(Buffer.from(requestId)),
        ),
        'OTLP 日志未导出',
      );
    } else {
      assert.equal(traceId, null);
    }

    console.log(
      `[api-smoke] 生产构建启动验证通过（docsEnabled=${docsEnabled}, otlp=${otlp}, node=${process.version}）`,
    );
  } finally {
    child.kill('SIGTERM');
    await exited;
  }
};

try {
  await runCase({ docsEnabled: false, otlp: true });
  await runCase({ docsEnabled: true, otlp: false });
} finally {
  collector.closeAllConnections();
  await new Promise((resolve) => collector.close(resolve));
}

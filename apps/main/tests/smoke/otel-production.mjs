import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// 在 pnpm run build:main 后运行，所有测试请求均在访问数据库前返回。
const MAIN_DIR = fileURLToPath(new URL('../..', import.meta.url));
const hasMetricBytes = (buffer, name) => buffer.includes(Buffer.from(name));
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

try {
  for (const settings of [
    { preload: false, logs: 'otlp', telemetry: 'otlp' },
    { preload: true, logs: 'otlp', telemetry: 'otlp' },
    { preload: true, logs: 'none', telemetry: 'otlp' },
    { preload: true, logs: 'none', telemetry: 'otlp', traces: 'none' },
    { preload: true, logs: 'none', telemetry: 'none' },
  ]) {
    const { preload } = settings;
    const tracesEnabled = (settings.traces ?? settings.telemetry) === 'otlp';
    const start = exported.length;
    const socket = createServer();
    socket.listen(0, '127.0.0.1');
    await once(socket, 'listening');
    const port = socket.address().port;
    await new Promise((resolve) => socket.close(resolve));
    const child = spawn(
      process.execPath,
      [
        ...(preload ? ['--import', './observability/telemetry.mjs'] : []),
        '.output/server/index.mjs',
      ],
      {
        cwd: MAIN_DIR,
        windowsHide: true,
        env: {
          ...inherited,
          NODE_ENV: 'production',
          HOST: '127.0.0.1',
          PORT: String(port),
          NITRO_HOST: '127.0.0.1',
          NITRO_PORT: String(port),
          NUXT_APP_SECRET: 'local-smoke-test-password-only-at-least-32-characters',
          DATABASE_URL: 'postgresql://smoke:smoke@127.0.0.1:1/smoke',
          OTEL_SDK_DISABLED: 'false',
          OTEL_LOGS_EXPORTER: settings.logs,
          OTEL_TRACES_EXPORTER: settings.traces ?? settings.telemetry,
          OTEL_METRICS_EXPORTER: settings.telemetry,
          OTEL_TRACES_SAMPLER: 'always_on',
          OTEL_METRIC_EXPORT_INTERVAL: '1000',
          OTEL_SERVICE_NAME: 'moelian-production-smoke',
          OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment=test',
          OTEL_EXPORTER_OTLP_LOGS_HEADERS: '',
          OTEL_EXPORTER_OTLP_HEADERS: '',
          OTEL_EXPORTER_OTLP_TRACES_HEADERS: '',
          OTEL_EXPORTER_OTLP_METRICS_HEADERS: '',
          OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: 'none',
          OTEL_EXPORTER_OTLP_TRACES_COMPRESSION: 'none',
          OTEL_EXPORTER_OTLP_METRICS_COMPRESSION: 'none',
          OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${collector.address().port}/v1/logs`,
          OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `http://127.0.0.1:${collector.address().port}/v1/traces`,
          OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `http://127.0.0.1:${collector.address().port}/v1/metrics`,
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
      for (let attempt = 0; !stdout.includes('Listening on') && attempt < 100; attempt++) {
        assert.equal(child.exitCode, null, '生产服务提前退出：' + stderr);
        await delay(100);
      }
      assert.ok(stdout.includes('Listening on'), '生产服务未能就绪');
      const responses = await Promise.all(
        [1, 2].map(() =>
          fetch(`http://127.0.0.1:${port}/api/admin/work?token=smoke-private`, {
            headers: { 'X-Request-Id': 'forged' },
          }),
        ),
      );
      const ids = responses.map((response) => response.headers.get('x-request-id'));
      const traceIds = responses.map((response) => response.headers.get('x-trace-id'));
      assert.ok(ids.every((id) => id && id !== 'forged'));
      assert.equal(new Set(ids).size, 2);
      for (const response of responses) assert.equal((await response.json()).code, 40001);
      // 通过参数校验失败验证已匹配的 API 路由，不执行 Prisma 查询。
      const invalid = await fetch(`http://127.0.0.1:${port}/api/web/work/invalid`);
      assert.equal((await invalid.json()).code, 1);
      const invalidRequestId = invalid.headers.get('x-request-id');
      assert.ok(invalidRequestId);
      // 验证 SSR 页面路由模板、CSR 页面、重定向、静态资源与未匹配 POST 路由（不访问数据库）。
      const setting = await fetch(`http://127.0.0.1:${port}/setting`);
      assert.equal(setting.status, 200);
      await setting.text();
      const login = await fetch(`http://127.0.0.1:${port}/login`);
      assert.equal(login.status, 200);
      await login.text();
      const rootRedirect = await fetch(`http://127.0.0.1:${port}/`, { redirect: 'manual' });
      assert.equal(rootRedirect.status, 301);
      await rootRedirect.text();
      const favicon = await fetch(`http://127.0.0.1:${port}/favicon.ico`);
      assert.equal(favicon.status, 200);
      await favicon.arrayBuffer();
      const notFound = await fetch(`http://127.0.0.1:${port}/api/smoke-not-found`, {
        method: 'POST',
      });
      assert.equal(notFound.status, 404);
      await notFound.text();
      const extraRequestIds = [setting, login, rootRedirect, favicon, notFound].map((response) =>
        response.headers.get('x-request-id'),
      );
      assert.ok(extraRequestIds.every(Boolean));
      const extraTraceIds = [setting, login, rootRedirect, favicon, notFound].map((response) =>
        response.headers.get('x-trace-id'),
      );
      const lastRequestId = extraRequestIds.at(-1);
      // HTTP 响应可能先于子进程 stdout 到达，等待最后一条请求摘要。
      for (let attempt = 0; attempt < 50 && !stdout.includes(lastRequestId); attempt++)
        await delay(10);
      for (let attempt = 0; attempt < 50 && settings.telemetry === 'otlp'; attempt++) {
        const recent = exported.slice(start);
        const allTraceIds = [...traceIds, ...extraTraceIds];
        if (
          (!tracesEnabled ||
            allTraceIds.every(
              (id) =>
                id &&
                recent.some(
                  (entry) =>
                    entry.path === '/v1/traces' && entry.body.includes(Buffer.from(id, 'hex')),
                ),
            )) &&
          recent.some(
            (entry) =>
              entry.path === '/v1/metrics' &&
              entry.body.includes(Buffer.from('http.server.request.duration')),
          ) &&
          (settings.logs !== 'otlp' ||
            [...ids, ...extraRequestIds].every((id) =>
              recent.some(
                (entry) => entry.path === '/v1/logs' && entry.body.includes(Buffer.from(id)),
              ),
            ))
        )
          break;
        await delay(100);
      }
      const records = stdout
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line));
      for (const id of ids) {
        const summaries = records.filter(
          (record) => record.request_id === id && record.event === 'http.request.completed',
        );
        assert.equal(summaries.length, 1);
        assert.equal(summaries[0].business_code, 40001);
        assert.equal(
          exported
            .slice(start)
            .filter((entry) => entry.path === '/v1/logs' && entry.body.includes(Buffer.from(id)))
            .length,
          settings.logs === 'otlp' ? 1 : 0,
        );
      }
      const recent = exported.slice(start);
      if (settings.telemetry === 'otlp') {
        if (tracesEnabled) assert.equal(new Set(traceIds).size, 2);
        else {
          assert.ok(traceIds.every((id) => id === null));
          assert.ok(!recent.some((entry) => entry.path === '/v1/traces'));
        }
        for (const id of tracesEnabled ? [...traceIds, ...extraTraceIds] : []) {
          assert.ok(
            id &&
              recent.some(
                (entry) =>
                  entry.path === '/v1/traces' && entry.body.includes(Buffer.from(id, 'hex')),
              ),
            '请求链路未导出',
          );
          assert.ok(
            records.some((record) => record.trace_id === id),
            '日志未关联 traceId',
          );
        }
        if (tracesEnabled) {
          const traces = Buffer.concat(
            recent.filter((entry) => entry.path === '/v1/traces').map((entry) => entry.body),
          );
          for (const spanName of [
            'GET /setting',
            'GET /login',
            'GET /',
            'GET /favicon.ico',
            'POST unmatched',
          ]) {
            assert.ok(hasMetricBytes(traces, spanName), `缺少链路名称：${spanName}`);
          }
          assert.ok(!hasMetricBytes(traces, 'GET /**'), '链路中不应再出现通配路由 GET /**');
        }
        const metrics = Buffer.concat(
          recent.filter((entry) => entry.path === '/v1/metrics').map((entry) => entry.body),
        );
        for (const name of [
          'http.server.request.duration',
          'moelian.http.server.requests',
          'process.memory.usage',
        ]) {
          assert.ok(hasMetricBytes(metrics, name), `缺少指标：${name}`);
        }
      } else {
        assert.ok(traceIds.every((id) => id === null));
        assert.equal(recent.length, 0);
      }
      assert.ok(
        records.some(
          (record) => record.route === '/api/web/work/:id' && record.business_code === 1,
        ),
      );
      assert.ok(records.some((record) => record.route === '/setting'));
      assert.ok(records.some((record) => record.route === '/login'));
      assert.ok(records.some((record) => record.route === '/'));
      assert.ok(records.some((record) => record.route === '/favicon.ico'));
      assert.ok(records.some((record) => record.route === 'unmatched' && record.method === 'POST'));
      assert.ok(!records.some((record) => record.route === '/**'));
      assert.ok(!stdout.includes('smoke-private'));
      // 链路导出不过滤属性（会包含 URL 查询串），仅校验日志与指标不泄露。
      assert.ok(
        !recent.some(
          (entry) =>
            entry.path !== '/v1/traces' && entry.body.includes(Buffer.from('smoke-private')),
        ),
      );
      console.log(
        `生产构建遥测验证通过（预加载：${preload}，日志：${settings.logs}，链路：${settings.traces ?? settings.telemetry}，指标：${settings.telemetry}）`,
      );
    } finally {
      child.kill();
      await exited;
    }
  }
} finally {
  collector.closeAllConnections();
  await new Promise((resolve) => collector.close(resolve));
}

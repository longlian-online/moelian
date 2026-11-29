import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

const execute = promisify(execFile);
const MAIN_DIR = fileURLToPath(new URL('../../..', import.meta.url));
const inherited = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('OTEL_')),
);
const script = `
import { initializeLogs, shutdownLogs } from './observability/logs.mjs';
import { createLogger } from 'winston';
import { OpenTelemetryTransportV3 } from '@opentelemetry/winston-transport';
initializeLogs();
createLogger({ transports: [new OpenTelemetryTransportV3()] }).info('otel-smoke-marker');
await shutdownLogs();
await shutdownLogs();
`;

describe('OTLP 日志导出', () => {
  it('Winston 日志通过 protobuf 发送一次，携带环境资源属性并在退出前刷新', async () => {
    const requests: Array<{ path: string; type: string; body: Buffer }> = [];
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
          body: Buffer.concat(chunks),
        });
        res.writeHead(200, { 'content-type': 'application/x-protobuf' }).end();
      })();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('未能分配端口');
      const env = {
        ...inherited,
        OTEL_SDK_DISABLED: 'false',
        OTEL_LOGS_EXPORTER: 'otlp',
        OTEL_SERVICE_NAME: 'moelian-smoke',
        OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment=test,service.version=smoke-version',
        OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${address.port}/v1/logs`,
        OTEL_EXPORTER_OTLP_LOGS_HEADERS: '',
        OTEL_EXPORTER_OTLP_HEADERS: '',
        OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: 'none',
      };
      await execute(process.execPath, ['--input-type=module', '-e', script], {
        cwd: MAIN_DIR,
        env,
        timeout: 15000,
      });
      expect(requests).toHaveLength(1);
      const [firstRequest] = requests;
      expect(firstRequest).toMatchObject({ path: '/v1/logs', type: 'application/x-protobuf' });
      for (const marker of [
        'otel-smoke-marker',
        'moelian-smoke',
        'smoke-version',
        'deployment.environment',
      ]) {
        expect(firstRequest?.body.includes(Buffer.from(marker))).toBe(true);
      }
      await execute(process.execPath, ['--input-type=module', '-e', script], {
        cwd: MAIN_DIR,
        env: { ...env, OTEL_SDK_DISABLED: 'true' },
        timeout: 15000,
      });
      expect(requests).toHaveLength(1);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 30000);

  it('导出端点不可用时不会导致业务进程失败', async () => {
    await expect(
      execute(process.execPath, ['--input-type=module', '-e', script], {
        cwd: MAIN_DIR,
        env: {
          ...inherited,
          OTEL_SDK_DISABLED: 'false',
          OTEL_LOGS_EXPORTER: 'otlp',
          OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'http://127.0.0.1:1/v1/logs',
        },
        timeout: 15000,
      }),
    ).resolves.toMatchObject({ stdout: '' });
  }, 20000);
});

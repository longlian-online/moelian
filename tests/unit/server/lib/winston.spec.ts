import { AsyncLocalStorage } from 'node:async_hooks';

import { logs } from '@opentelemetry/api';
import {
  InMemoryLogRecordExporter,
  LoggerProvider,
  SimpleLogRecordProcessor,
} from '@opentelemetry/sdk-logs';
import { useEvent } from 'nitropack/runtime';
import { afterAll, expect, it, vi } from 'vitest';

import logger from '~/server/lib/winston';

vi.mock('nitropack/runtime', () => ({ useEvent: vi.fn<typeof useEvent>() }));

const exporter = new InMemoryLogRecordExporter();
const provider = new LoggerProvider({
  processors: [new SimpleLogRecordProcessor({ exporter })],
});
logs.setGlobalLoggerProvider(provider);
// 保留真实的 OTel 传输通道和格式化流程，关闭控制台输出以减少测试噪声。
for (const transport of logger.transports.filter((item) => item.constructor.name === 'Console')) {
  logger.remove(transport);
}
afterAll(async () => {
  logger.close();
  await provider.shutdown();
  logs.disable();
});

it('异步业务日志使用各自的请求上下文，发送前统一脱敏', async () => {
  const storage = new AsyncLocalStorage<ReturnType<typeof useEvent>>();
  vi.mocked(useEvent).mockImplementation(() => {
    const event = storage.getStore();
    if (!event) throw new Error('无请求上下文');
    return event;
  });
  const { createApp, defineEventHandler, toNodeListener } = await import('h3');
  const { createServer } = await import('node:http');
  const app = createApp();
  app.use(
    defineEventHandler((event) => {
      event.context.requestLog = { requestId: event.path, startedAt: 0 };
      return storage.run(event, async () => {
        await new Promise((resolve) => setTimeout(resolve, event.path === '/first' ? 10 : 1));
        logger.info('业务日志', { password: 'private', error: new Error('token=private') });
        return 'ok';
      });
    }),
  );
  const server = createServer(toNodeListener(app));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('未分配端口');
    await Promise.all(
      ['/first', '/second'].map((path) =>
        fetch(`http://127.0.0.1:${address.port}${path}`).then((response) => response.text()),
      ),
    );
    await provider.forceFlush();
    const records = exporter.getFinishedLogRecords();
    expect(records).toHaveLength(2);
    expect(
      records
        .map((record) => record.attributes.request_id)
        .toSorted((left, right) =>
          (typeof left === 'string' ? left : '').localeCompare(
            typeof right === 'string' ? right : '',
          ),
        ),
    ).toEqual(['/first', '/second']);
    for (const record of records) {
      expect(record.attributes.password).toBe('[REDACTED]');
      expect(JSON.stringify(record.attributes)).not.toContain('private');
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

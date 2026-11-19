import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { H3Event } from 'h3';
const mocks = vi.hoisted(() => ({
  reader: vi.fn(), recordView: vi.fn(), list: vi.fn(), find: vi.fn(), remove: vi.fn(), clear: vi.fn(),
  body: vi.fn(), query: vi.fn(), params: vi.fn(),
}));
vi.mock('~/server/service/history', () => ({ ...mocks, requireHistoryReader: mocks.reader }));
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => ({ storage: { cos: { url: 'base' } } }) }));
let handlers: Array<(event: H3Event) => unknown>;
const event = {} as H3Event;
beforeAll(async () => {
  vi.stubGlobal('defineWrappedResponseHandler', (callback: unknown) => callback);
  vi.stubGlobal('readBody', mocks.body);
  vi.stubGlobal('getQuery', mocks.query);
  vi.stubGlobal('getRouterParams', mocks.params);
  vi.stubGlobal('useRuntimeConfig', () => ({ storage: { cos: { url: 'base' } } }));
  handlers = [
    (await import('~/server/api/web/history/view.post')).default,
    (await import('~/server/api/web/history/index.get')).default,
    (await import('~/server/api/web/history/[workId].get')).default,
    (await import('~/server/api/web/history/[workId].delete')).default,
    (await import('~/server/api/web/history/index.delete')).default,
  ];
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetAllMocks();
  mocks.reader.mockResolvedValue(7);
  mocks.body.mockResolvedValue({ workId: 3 });
  mocks.query.mockReturnValue({});
  mocks.params.mockReturnValue({ workId: '3' });
});
test('五个入口均先通过共用reader鉴权，失败后无读写', async () => {
  mocks.reader.mockRejectedValue(new Error('unauthorized'));
  for (const handler of handlers) await expect(handler(event)).rejects.toThrow('unauthorized');
  for (const fn of [mocks.body, mocks.query, mocks.params, mocks.recordView, mocks.list, mocks.find, mocks.remove, mocks.clear]) {
    expect(fn).not.toHaveBeenCalled();
  }
});
test('五个入口仅使用helper返回的readerId', async () => {
  for (const handler of handlers) await handler(event);
  expect(mocks.recordView).toHaveBeenCalledWith(7, 3);
  expect(mocks.list).toHaveBeenCalledWith(7, { page: 1, pageSize: 20, type: 'all' }, 'base');
  expect(mocks.find).toHaveBeenCalledWith(7, 3, 'base');
  expect(mocks.remove).toHaveBeenCalledWith(7, 3);
  expect(mocks.clear).toHaveBeenCalledWith(7);
});
test('边界拒绝前端readerId和非法workId，不能触发service', async () => {
  mocks.body.mockResolvedValue({ workId: 3, readerId: 8 });
  await expect(handlers[0](event)).rejects.toThrow();
  mocks.query.mockReturnValue({ readerId: 8 });
  await expect(handlers[1](event)).rejects.toThrow();
  mocks.params.mockReturnValue({ workId: '3 OR 1=1' });
  await expect(handlers[2](event)).rejects.toThrow();
  await expect(handlers[3](event)).rejects.toThrow();
  for (const fn of [mocks.recordView, mocks.list, mocks.find, mocks.remove]) expect(fn).not.toHaveBeenCalled();
});

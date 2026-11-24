import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { H3Event } from 'h3';
const mocks = vi.hoisted(() => ({ requireSession: vi.fn(), findReader: vi.fn(), clear: vi.fn() }));
vi.mock('~/server/repository/reader', () => ({ findEnabledReaderById: mocks.findReader }));
let get: typeof import('~/server/api/web/session/index.get').default;
let remove: typeof import('~/server/api/web/session/index.delete').default;
const event = {} as H3Event;
beforeAll(async () => {
  vi.stubGlobal('defineWrappedResponseHandler', (callback: unknown) => callback);
  vi.stubGlobal('requireUserSession', mocks.requireSession);
  vi.stubGlobal('getUserSession', mocks.requireSession);
  vi.stubGlobal('clearUserSession', mocks.clear);
  get = (await import('~/server/api/web/session/index.get')).default;
  remove = (await import('~/server/api/web/session/index.delete')).default;
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSession.mockResolvedValue({ user: { id: 7, accountType: 'reader' } });
  mocks.findReader.mockResolvedValue({ id: 7, username: 'Alice', session_version: 0 });
});
test('GET 使用数据库中的当前读者资料', async () => {
  expect(await get(event)).toEqual({ id: 7, username: 'Alice', accountType: 'reader' });
  expect(mocks.findReader).toHaveBeenCalledWith(7);
});
test.each(['admin', undefined])('GET 拒绝 %s 会话且不使用碰撞 ID 查询', async (accountType) => {
  mocks.requireSession.mockResolvedValue({ user: { id: 7, accountType } });
  await expect(get(event)).rejects.toMatchObject({ statusCode: 401 });
  expect(mocks.findReader).not.toHaveBeenCalled();
});
test('GET 拒绝已停用或删除的读者', async () => {
  mocks.findReader.mockResolvedValue(null);
  await expect(get(event)).rejects.toMatchObject({ statusCode: 401 });
});

test.each([undefined, 0, 1])('密码重置后拒绝旧版本会话 %j', async version => {
  mocks.findReader.mockResolvedValue({ id: 7, username: 'Alice', session_version: 2 });
  mocks.requireSession.mockResolvedValue({ user: { id: 7, accountType: 'reader' }, secure: { readerSessionVersion: version } });
  await expect(get(event)).rejects.toMatchObject({ statusCode: 401 });
});
test('重置后重新登录的版本可以恢复会话，响应不包含服务端版本', async () => {
  mocks.findReader.mockResolvedValue({ id: 7, username: 'Alice', session_version: 2 });
  mocks.requireSession.mockResolvedValue({ user: { id: 7, accountType: 'reader' }, secure: { readerSessionVersion: 2 } });
  expect(await get(event)).toEqual({ id: 7, username: 'Alice', accountType: 'reader' });
});
test.each(['admin', undefined])('DELETE 不清除 %s 会话', async (accountType) => {
  mocks.requireSession.mockResolvedValue({ user: { id: 7, accountType } });
  await remove(event);
  expect(mocks.clear).not.toHaveBeenCalled();
});
test('DELETE 未登录可安全调用', async () => {
  mocks.requireSession.mockResolvedValue({});
  await remove(event);
  expect(mocks.clear).not.toHaveBeenCalled();
});
test('DELETE 清除读者会话且可重复调用', async () => {
  await remove(event);
  await remove(event);
  expect(mocks.clear).toHaveBeenCalledTimes(2);
});

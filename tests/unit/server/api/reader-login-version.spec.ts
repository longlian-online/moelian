import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { H3Event } from 'h3';
const mocks = vi.hoisted(() => ({ body: vi.fn(), replace: vi.fn(), login: vi.fn() }));
const config = vi.hoisted(() => ({ readerPassword: {}, redisUrl: 'mock', emailCodeSecret: 'test', emailCode: {}, storage: { cos: { url: 'base' } } }));
vi.mock('~/server/service/reader-session', () => ({ loginReader: mocks.login }));
vi.mock('~/server/service/email-login', () => ({ loginByEmailCode: mocks.login }));
vi.mock('~/server/service/registration', () => ({ registerUser: mocks.login }));
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => config }));
let handlers: Array<(event: H3Event) => unknown>;
const event = {} as H3Event;
const publicReader = { id: 7, username: 'Alice', accountType: 'reader' };
beforeAll(async () => {
  vi.stubGlobal('defineWrappedResponseHandler', (fn: unknown) => fn);
  vi.stubGlobal('readBody', mocks.body);
  vi.stubGlobal('replaceUserSession', mocks.replace);
  vi.stubGlobal('useRuntimeConfig', () => config);
  handlers = [
    (await import('~/server/api/web/session/password.post')).default,
    (await import('~/server/api/web/session/index.post')).default,
    (await import('~/server/api/web/register/index.post')).default,
  ];
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetAllMocks();
  mocks.login.mockResolvedValue({ ...publicReader, sessionVersion: 3 });
});
test.each([
  [0, { username: 'Alice', password: 'NewExample123' }],
  [1, { email: 'reader@example.com', code: '123456' }],
  [2, { username: 'Alice', email: 'reader@example.com', credential: 'a'.repeat(64), password: 'NewExample123' }],
])('登录/注册入口 %s 将版本放入 secure Cookie，公开响应保留原结构', async (index, input) => {
  mocks.body.mockResolvedValue(input);
  expect(await handlers[index as number](event)).toEqual(publicReader);
  expect(mocks.replace).toHaveBeenCalledWith(event, { user: publicReader, secure: { readerSessionVersion: 3 } });
});

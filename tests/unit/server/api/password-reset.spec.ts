import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { H3Event } from 'h3';
const mocks = vi.hoisted(() => ({ body: vi.fn(), send: vi.fn(), verify: vi.fn(), reset: vi.fn(), session: vi.fn(), clear: vi.fn() }));
const config = vi.hoisted(() => ({ smtp: {}, emailCodeSecret: 'test-secret', redisUrl: 'mock', emailCode: { codeTtlSeconds: 600, cooldownSeconds: 60 } }));
vi.mock('~/server/service/email-verification', () => ({ sendResetCode: mocks.send }));
vi.mock('~/server/service/password-reset', () => ({ verifyResetEmail: mocks.verify, resetReaderPassword: mocks.reset }));
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => config }));
const input = { email: 'reader@example.com', credential: 'a'.repeat(64), password: 'NewExample123' };
let send: (event: H3Event) => unknown, verify: (event: H3Event) => unknown, reset: (event: H3Event) => unknown;
const event = {} as H3Event;
beforeAll(async () => {
  vi.stubGlobal('defineWrappedResponseHandler', (fn: unknown) => fn);
  vi.stubGlobal('readBody', mocks.body);
  vi.stubGlobal('useRuntimeConfig', () => config);
  vi.stubGlobal('getUserSession', mocks.session);
  vi.stubGlobal('clearUserSession', mocks.clear);
  send = (await import('~/server/api/web/password-reset/code.post')).default;
  verify = (await import('~/server/api/web/password-reset/verify.post')).default;
  reset = (await import('~/server/api/web/password-reset/index.post')).default;
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetAllMocks();
  mocks.body.mockResolvedValue(input);
  mocks.reset.mockResolvedValue(7);
  mocks.session.mockResolvedValue({ user: { id: 7, accountType: 'reader' } });
});
test('发码入口规范化邮箱并使用 reset 发码服务', async () => {
  mocks.body.mockResolvedValue({ email: ' reader@example.com ' });
  await send(event);
  expect(mocks.send).toHaveBeenCalledWith(input.email, {
    smtp: config.smtp, emailCodeSecret: config.emailCodeSecret, rateLimit: { redisUrl: 'mock', ...config.emailCode },
  });
});
test('两个验证码入口拒绝非法输入，不触发业务操作', async () => {
  mocks.body.mockResolvedValue({ email: 'bad', code: '1' });
  await expect(send(event)).rejects.toThrow();
  await expect(verify(event)).rejects.toThrow();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(mocks.verify).not.toHaveBeenCalled();
});
test('校验验证码后返回重置凭证，不建立登录会话', async () => {
  mocks.body.mockResolvedValue({ email: input.email, code: '123456' });
  mocks.verify.mockResolvedValue({ credential: input.credential, expiresIn: 600 });
  expect(await verify(event)).toEqual({ credential: input.credential, expiresIn: 600 });
  expect(mocks.reset).not.toHaveBeenCalled();
  expect(mocks.clear).not.toHaveBeenCalled();
});
test('重置成功后清除本浏览器同一读者的旧会话，响应无密码或凭证', async () => {
  expect(await reset(event)).toEqual({ readerId: 7, message: '密码已重置，请使用新密码登录' });
  expect(mocks.reset).toHaveBeenCalledWith(input, 'mock');
  expect(mocks.clear).toHaveBeenCalledWith(event);
});
test.each([{}, { user: { id: 7, accountType: 'admin' } }, { user: { id: 8, accountType: 'reader' } }])('不清除无关身份的会话 %j', async session => {
  mocks.session.mockResolvedValue(session);
  await reset(event);
  expect(mocks.clear).not.toHaveBeenCalled();
});
test('缺少凭证不能提交新密码；业务失败不清除现有会话', async () => {
  mocks.body.mockResolvedValue({ ...input, credential: undefined, code: '123456' });
  await expect(reset(event)).rejects.toThrow();
  expect(mocks.reset).not.toHaveBeenCalled();
  mocks.body.mockResolvedValue(input);
  mocks.reset.mockRejectedValue(new Error('expired'));
  await expect(reset(event)).rejects.toThrow('expired');
  expect(mocks.clear).not.toHaveBeenCalled();
});

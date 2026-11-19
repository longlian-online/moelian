import { afterEach, expect, test, vi } from 'vitest';
import { useReaderAuth } from '~/composables/useReaderAuth';
import { ErrorMap } from '~/shared/errors';
const reader = { id: 1, username: 'Alice', accountType: 'reader' };
const ok = (data: unknown = reader) => ({ code: 0, message: 'ok', data });
afterEach(() => vi.useRealTimers());
test('初始化从服务端恢复读者，不接受后台会话', async () => {
 const request = vi.fn().mockResolvedValue(ok());
 const state = useReaderAuth(request);
 await state.initialize();
 expect(request).toHaveBeenCalledWith('/api/web/session', undefined);
 expect(state.reader.value).toEqual(reader);
 request.mockResolvedValue(ok({ ...reader, accountType: 'admin' }));
 await state.initialize();
 expect(state.reader.value).toBeNull();
 expect(state.initialized.value).toBe(true);
});
test('HTTP成功但业务失败不登录，显示服务端业务错误', async () => {
 const state = useReaderAuth(vi.fn().mockResolvedValue({ code: 123, message: '密码错误', data: null }));
 expect(await state.login('password', { username: 'Alice', password: 'incorrect' })).toBe(false);
 expect(state.error.value).toBe('密码错误');
 expect(state.reader.value).toBeNull();
});
test('防止重复提交，成功登录和退出不跳转', async () => {
 let resolve!: (value: ReturnType<typeof ok>) => void;
 const request = vi.fn().mockImplementationOnce(() => new Promise(r => { resolve = r; })).mockResolvedValue(ok(null));
 const state = useReaderAuth(request);
 const pending = state.login('password', { username: 'Alice', password: 'abc12345' });
 expect(await state.login('password', {})).toBe(false);
 expect(request).toHaveBeenCalledTimes(1);
 resolve(ok());
 expect(await pending).toBe(true);
 expect(state.reader.value).toEqual(reader);
 expect(await state.logout()).toBe(true);
 expect(state.reader.value).toBeNull();
});
test('验证码60秒按时间戳而非回调次数计时，失败不开始冷却', async () => {
 vi.useFakeTimers();
 vi.setSystemTime(100_000);
 const request = vi.fn().mockResolvedValue(ok(null));
 const state = useReaderAuth(request);
 await state.sendCode('login', 'alice@example.com');
 expect(state.loginSeconds.value).toBe(60);
 expect(await state.sendCode('login', 'alice@example.com')).toBe(false);
 vi.setSystemTime(145_500);
 state.tick();
 expect(state.loginSeconds.value).toBe(15);
 vi.setSystemTime(160_001);
 await state.sendCode('login', 'alice@example.com');
 expect(request).toHaveBeenCalledTimes(2);
 request.mockResolvedValue({ code: 12, message: '发送失败', data: null });
 await state.sendCode('register', 'alice@example.com');
 expect(state.registerSeconds.value).toBe(0);
 expect(state.error.value).toBe('发送失败');
});
test.each([
  ErrorMap.LOGIN_EMAIL_NOT_REGISTERED,
  ErrorMap.READER_ACCOUNT_UNAVAILABLE,
])('登录发码业务错误 $code 显示提示且不启动倒计时', async (error) => {
  const request = vi.fn().mockResolvedValue({ ...error, data: null });
  const state = useReaderAuth(request);
  expect(await state.sendCode('login', 'alice@example.com')).toBe(false);
  expect(state.error.value).toBe(error.message);
  expect(state.loginSeconds.value).toBe(0);
  expect(state.busy.value).toBe(false);
});

test('已注册邮箱的业务错误不开始冷却，允许立即重试', async () => {
 const request = vi.fn().mockResolvedValue({ ...ErrorMap.REGISTER_EMAIL_TAKEN, data: null });
 const state = useReaderAuth(request);
 expect(await state.sendCode('register', 'alice@example.com')).toBe(false);
 expect(state.error.value).toBe('该邮箱已注册，请直接登录');
 expect(state.registerSeconds.value).toBe(0);
 expect(state.loginSeconds.value).toBe(0);
 expect(state.busy.value).toBe(false);
 request.mockResolvedValue(ok(null));
 expect(await state.sendCode('register', 'other@example.com')).toBe(true);
 expect(request).toHaveBeenCalledTimes(2);
 expect(state.registerSeconds.value).toBe(60);
});
test('注册确认密码校验，不把确认字段发给服务端', async () => {
 const request = vi.fn().mockResolvedValue(ok());
 const state = useReaderAuth(request);
 const input = { username: 'Alice_name', password: 'abc12345' };
 expect(await state.register(input, input.password)).toBe(false);
 expect(request).not.toHaveBeenCalled();
 request.mockResolvedValueOnce(ok({ credential: 'a'.repeat(64), expiresIn: 600 }));
 expect(await state.verifyRegistration({ email: 'alice@example.com', code: '123456' })).toBe(true);
 expect(state.registrationVerified.value).toBe(true);
 request.mockClear();
 expect(await state.register(input, 'different')).toBe(false);
 expect(request).not.toHaveBeenCalled();
 expect(state.error.value).toBe('两次输入的密码不一致');
 expect(await state.register(input, input.password)).toBe(true);
 expect(request).toHaveBeenCalledWith('/api/web/register', { method: 'POST', body: { ...input, email: 'alice@example.com', credential: 'a'.repeat(64) } });
 expect(state.registrationVerified.value).toBe(false);
});
test('邮箱登录复用共享DTO；网络错误和无效输入均不成功', async () => {
 const request = vi.fn().mockRejectedValue(new Error('网络不可用'));
 const state = useReaderAuth(request);
 expect(await state.login('email', { email: 'bad', code: '1' })).toBe(false);
 expect(request).not.toHaveBeenCalled();
 expect(await state.login('email', { email: 'alice@example.com', code: '123456' })).toBe(false);
 expect(state.error.value).toBe('网络不可用');
 expect(state.busy.value).toBe(false);
});

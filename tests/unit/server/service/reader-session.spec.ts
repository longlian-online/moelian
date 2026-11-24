import { beforeEach, expect, test, vi } from 'vitest';
import { loginReader as login } from '~/server/service/reader-session';
const mocks = vi.hoisted(() => ({ findReaderByUsername: vi.fn(), recordReaderLogin: vi.fn(), compare: vi.fn() }));
vi.mock('~/server/repository/reader', () => mocks);
vi.mock('bcrypt', () => ({ default: { compare: mocks.compare } }));
const limits = vi.hoisted(() => ({ checkReaderPasswordLimit: vi.fn(), recordReaderPasswordFailure: vi.fn(), clearReaderPasswordFailures: vi.fn() }));
vi.mock('~/server/service/reader-password-rate-limit', () => limits);
const config = { redisUrl: 'redis://mock', windowSeconds: 900, maxAttempts: 5, lockSeconds: 900 };
const loginReader = (input: Parameters<typeof login>[0]) => login(input, config);

beforeEach(() => {
  vi.resetAllMocks();
  limits.checkReaderPasswordLimit.mockResolvedValue('revision');
  mocks.findReaderByUsername.mockResolvedValue({ id: 7, username: 'Alice', password: 'hash', status: 'Enable', deleted_at: null, session_version: 2 });
  mocks.compare.mockResolvedValue(true);
  mocks.recordReaderLogin.mockResolvedValue({ count: 1 });
});

test('Redis 预检失败时不查询账号，不继续登录', async () => {
  limits.checkReaderPasswordLimit.mockRejectedValue(new Error('服务不可用'));
  await expect(loginReader({ username: 'Alice', password: 'secret' })).rejects.toThrow('服务不可用');
  expect(mocks.findReaderByUsername).not.toHaveBeenCalled();
});

test('中文密码在比较和限流前拒绝，提示只支持英文数字或英文符号', async () => {
  await expect(loginReader({ username: 'Alice', password: 'a1' + '中'.repeat(24) + 'X' })).rejects.toThrow('密码不能包含中文或中文符号');
  expect(mocks.compare).not.toHaveBeenCalled();
  expect(limits.checkReaderPasswordLimit).not.toHaveBeenCalled();
});
test.each([true, false])('不存在与密码错误均计数并返回相同业务错误 %s', async (missing) => {
  if (missing) mocks.findReaderByUsername.mockResolvedValue(null);
  else mocks.compare.mockResolvedValue(false);
  await expect(loginReader({ username: 'Alice', password: 'secret' })).rejects.toMatchObject({ code: 10001, message: '账号或密码错误' });
  expect(limits.recordReaderPasswordFailure).toHaveBeenCalledWith('Alice', config);
  expect(limits.clearReaderPasswordFailures).not.toHaveBeenCalled();
});
test('成功使用预检版本清计数，清理故障不返回会话', async () => {
  limits.clearReaderPasswordFailures.mockRejectedValue(new Error('服务不可用'));
  await expect(loginReader({ username: 'Alice', password: 'secret' })).rejects.toThrow('服务不可用');
  expect(limits.clearReaderPasswordFailures).toHaveBeenCalledWith('Alice', 'revision', config);
});
test('密码登录只返回 Reader 契约并更新 last_login', async () => {
  expect(await loginReader({ username: 'Alice', password: 'secret' })).toEqual({ id: 7, username: 'Alice', accountType: 'reader', sessionVersion: 2 });
  expect(mocks.recordReaderLogin).toHaveBeenCalledWith(7, expect.any(Date), 2);
});
test('不存在的读者不登录', async () => {
  mocks.findReaderByUsername.mockResolvedValue(null);
  await expect(loginReader({ username: 'Alice', password: 'secret' })).rejects.toThrow();
  expect(mocks.recordReaderLogin).not.toHaveBeenCalled();
});
test('密码错误不更新登录时间', async () => {
  mocks.compare.mockResolvedValue(false);
  await expect(loginReader({ username: 'Alice', password: 'secret' })).rejects.toThrow();
  expect(mocks.recordReaderLogin).not.toHaveBeenCalled();
});
test.each([{ status: 'Disable', deleted_at: null }, { status: 'Enable', deleted_at: new Date() }])('停用或删除不能登录', async (state) => {
  mocks.findReaderByUsername.mockResolvedValue({ id: 7, password: 'hash', ...state });
  await expect(loginReader({ username: 'Alice', password: 'secret' })).rejects.toThrow();
  expect(mocks.recordReaderLogin).not.toHaveBeenCalled();
});
test('登录过程中被停用不能建立会话', async () => {
  mocks.recordReaderLogin.mockResolvedValue({ count: 0 });
  await expect(loginReader({ username: 'Alice', password: 'secret' })).rejects.toThrow();
});

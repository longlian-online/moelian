import { createHmac } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';
import { REGISTER_CODE_INVALID } from '~/server/types/business_exception';

const mocks = vi.hoisted(() => ({ consumeLoginCode: vi.fn(), getResourceURL: vi.fn() }));
vi.mock('~/server/repository/email-verification', () => ({ consumeLoginCode: mocks.consumeLoginCode }));
vi.mock('~/server/service/resource', () => ({ getResourceURL: mocks.getResourceURL }));
import { loginByEmailCode } from '~/server/service/email-login';

const input = { email: 'User@Example.com', code: '012345' };
const secret = 'a'.repeat(32);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getResourceURL.mockReturnValue('/Default/Avatar');
});

test('有效登录码建立与密码登录相同的会话资料，且区分注册用途', async () => {
  mocks.consumeLoginCode.mockImplementation(async (args) => {
    expect(args.email).toBe(input.email);
    const loginHash = createHmac('sha256', secret).update(`login:${input.email}:${input.code}`).digest('hex');
    const registerHash = createHmac('sha256', secret).update(`register:${input.email}:${input.code}`).digest('hex');
    expect(args.verifyHash(loginHash)).toBe(true);
    expect(args.verifyHash(registerHash)).toBe(false);
    expect(args.verifyHash('bad hash')).toBe(false);
    return { kind: 'valid', user: { id: 1, username: 'Alice' } };
  });
  expect(await loginByEmailCode(input, secret, 'https://example.com')).toEqual({
    id: 1, username: 'Alice', accountType: 'reader',
  });
});

test('无效验证码不产生会话资料', async () => {
  mocks.consumeLoginCode.mockResolvedValue({ kind: 'invalid' });
  await expect(loginByEmailCode(input, secret, '')).rejects.toThrow(REGISTER_CODE_INVALID);
});

test('密钥未配置时拒绝校验', async () => {
  await expect(loginByEmailCode(input, '', '')).rejects.toThrow('尚未配置');
  expect(mocks.consumeLoginCode).not.toHaveBeenCalled();
});

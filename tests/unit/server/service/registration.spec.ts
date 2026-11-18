import { beforeEach, expect, test, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { Prisma } from '~/server/lib/prisma';
import { REGISTER_ACCOUNT_TAKEN, REGISTER_CODE_INVALID } from '~/server/types/business_exception';

const mocks = vi.hoisted(() => ({ createUserWithCode: vi.fn() }));
vi.mock('~/server/repository/email-verification', () => ({ createUserWithCode: mocks.createUserWithCode }));
vi.mock('~/server/service/resource', () => ({ getDefaultResourceURLByType: () => 'https://example.com/avatar' }));

import { registerUser } from '~/server/service/registration';
const input = { email: 'User@Example.com', username: 'Alice__', password: 'hello123!', code: '123456' };
const secret = 'a'.repeat(32);

beforeEach(() => vi.clearAllMocks());

test('正确验证码创建用户，密码传给仓储前已哈希且返回值不泄露凭据', async () => {
  mocks.createUserWithCode.mockImplementation(async (args) => {
    const hash = createHmac('sha256', secret).update(`register:${input.email}:${input.code}`).digest('hex');
    expect(args.verifyHash(hash)).toBe(true);
    expect(args.verifyHash('0'.repeat(64))).toBe(false);
    expect(args.passwordHash).not.toBe(input.password);
    expect(args.email).toBe(input.email);
    expect(args.username).toBe(input.username);
    return { kind: 'created', user: { id: 1, nickname: input.username, role: 'Normal' } };
  });
  expect(await registerUser(input, secret, 'https://example.com')).toEqual({
    id: 1, nickname: 'Alice__', role: 'Normal', avatar: 'https://example.com/avatar',
  });
});

test('验证码失效时拒绝注册', async () => {
  mocks.createUserWithCode.mockResolvedValue({ kind: 'invalid' });
  await expect(registerUser(input, secret, '')).rejects.toThrow(REGISTER_CODE_INVALID);
});

test('并发重名由数据库唯一约束兜底', async () => {
  mocks.createUserWithCode.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: '6.19.0' }));
  await expect(registerUser(input, secret, '')).rejects.toThrow(REGISTER_ACCOUNT_TAKEN);
});

test('缺少验证码密钥时不查询数据库', async () => {
  await expect(registerUser(input, '', '')).rejects.toThrow('尚未配置');
  expect(mocks.createUserWithCode).not.toHaveBeenCalled();
});

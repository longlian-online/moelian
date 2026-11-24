import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import bcrypt from 'bcrypt';
import { createHmac } from 'node:crypto';
import { Prisma } from '~/server/lib/prisma';
import { registerUser, verifyRegistrationEmail } from '~/server/service/registration';
const mocks = vi.hoisted(() => ({ consume: vi.fn(), create: vi.fn(), acquire: vi.fn(), finish: vi.fn(), issue: vi.fn(), rate: vi.fn() }));
vi.mock('~/server/repository/email-verification', () => ({ consumeRegisterCode: mocks.consume }));
vi.mock('~/server/repository/reader', () => ({ createReader: mocks.create }));
vi.mock('~/server/service/registration-credential', () => ({ acquireRegistrationCredential: mocks.acquire, finishRegistrationCredential: mocks.finish, issueRegistrationCredential: mocks.issue, registrationCredentialTtl: 600 }));
vi.mock('~/server/service/email-code-rate-limit', () => ({ consumeEmailCode: mocks.rate }));
const input = { email: 'alice@example.com', username: '123', password: 'hello123!', credential: 'a'.repeat(64) };
const config = { redisUrl: 'mock', cooldownSeconds: 60, codeTtlSeconds: 600 };
afterEach(() => vi.restoreAllMocks());
beforeEach(() => {
 vi.resetAllMocks(); mocks.acquire.mockResolvedValue('owner'); mocks.finish.mockResolvedValue(undefined);
 mocks.create.mockResolvedValue({ id: 1, username: '123', session_version: 0 }); mocks.consume.mockResolvedValue(true); mocks.issue.mockResolvedValue(input.credential);
});
test('验证码先经服务端验证消费，再签发凭证', async () => {
 const secret = 's'.repeat(32);
 mocks.consume.mockImplementation(async args => {
  expect(args.verifyHash(createHmac('sha256', secret).update(`register:${input.email}:123456`).digest('hex'))).toBe(true);
  expect(args.verifyHash('bad')).toBe(false); return true;
 });
 expect(await verifyRegistrationEmail({ email: input.email, code: '123456' }, secret, config)).toEqual({ credential: input.credential, expiresIn: 600 });
});
test('无效验证码不签发凭证', async () => {
 mocks.consume.mockResolvedValue(false);
 await expect(verifyRegistrationEmail({ email: input.email, code: '123456' }, 's'.repeat(32), config)).rejects.toThrow();
 expect(mocks.issue).not.toHaveBeenCalled();
});
test('凭证成功注册后消费，密码哈希且响应无凭据', async () => {
 expect(await registerUser(input, 'mock')).toEqual({ id: 1, username: '123', accountType: 'reader', sessionVersion: 0 });
 expect(mocks.create.mock.calls[0][0].passwordHash).not.toBe(input.password);
 expect(mocks.finish).toHaveBeenCalledWith(input.credential, 'owner', true, 'mock');
});
test('重用/过期/其他邮箱/并发锁失败均不得创建', async () => {
 const hash = vi.spyOn(bcrypt, 'hash');
 mocks.acquire.mockResolvedValue(null);
 await expect(registerUser(input, 'mock')).rejects.toThrow(); expect(mocks.create).not.toHaveBeenCalled();
 expect(hash).not.toHaveBeenCalled();
});

test('取得凭证锁后才哈希，哈希失败会释放自己的锁', async () => {
 const hash = vi.spyOn(bcrypt, 'hash').mockImplementation(() => { throw new Error('hash failed'); });
 await expect(registerUser(input, 'mock')).rejects.toThrow('hash failed');
 expect(mocks.acquire.mock.invocationCallOrder[0]).toBeLessThan(hash.mock.invocationCallOrder[0]);
 expect(mocks.finish).toHaveBeenCalledWith(input.credential, 'owner', false, 'mock');
 expect(mocks.create).not.toHaveBeenCalled();
});
test('用户名冲突释放自己的锁，可用同一凭证重试', async () => {
 mocks.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: '6' }));
 await expect(registerUser(input, 'mock')).rejects.toThrow();
 expect(mocks.finish).toHaveBeenCalledWith(input.credential, 'owner', false, 'mock');
 await expect(registerUser(input, 'mock')).resolves.toMatchObject({ id: 1 });
});
test('PG成功而Redis清理失败仍返回已创建账号', async () => {
 mocks.finish.mockRejectedValue(new Error('redis unavailable'));
 await expect(registerUser(input, 'mock')).resolves.toMatchObject({ id: 1 });
});
test('旧验证码单步请求不能绕过凭证', async () => {
 await expect(registerUser({ ...input, credential: undefined }, 'mock')).rejects.toThrow();
 expect(mocks.acquire).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled();
});

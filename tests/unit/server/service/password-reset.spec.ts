import { createHmac } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';
import { resetReaderPassword, verifyResetEmail } from '~/server/service/password-reset';
import { ErrorMap } from '~/shared/errors';
const mocks = vi.hoisted(() => ({
  consume: vi.fn(), issue: vi.fn(), acquire: vi.fn(), finish: vi.fn(), reader: vi.fn(), replace: vi.fn(), hash: vi.fn(), clear: vi.fn(), rate: vi.fn(),
}));
vi.mock('bcrypt', () => ({ default: { hash: mocks.hash } }));
vi.mock('~/server/repository/email-verification', () => ({ consumeResetCode: mocks.consume }));
vi.mock('~/server/repository/reader', () => ({ findEnabledReaderById: mocks.reader, replaceReaderPassword: mocks.replace }));
vi.mock('~/server/service/password-reset-credential', () => ({
  issueResetCredential: mocks.issue, acquireResetCredential: mocks.acquire, finishResetCredential: mocks.finish, resetCredentialTtl: 600,
}));
vi.mock('~/server/service/reader-password-rate-limit', () => ({ clearReaderPasswordLimit: mocks.clear }));
vi.mock('~/server/service/email-code-rate-limit', () => ({ consumeEmailCode: mocks.rate }));

const input = { email: 'reader@example.com', credential: 'a'.repeat(64), password: 'NewExample123' };
const config = { redisUrl: 'mock', cooldownSeconds: 60, codeTtlSeconds: 600 };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.consume.mockResolvedValue({ kind: 'valid', user: { id: 7, username: 'Alice', session_version: 2 } });
  mocks.issue.mockResolvedValue(input.credential);
  mocks.acquire.mockResolvedValue({ owner: 'owner', readerId: 7, sessionVersion: 2 });
  mocks.reader.mockResolvedValue({ id: 7, username: 'Alice', session_version: 2 });
  mocks.replace.mockResolvedValue({ count: 1 });
  mocks.hash.mockResolvedValue('new-hash');
  mocks.clear.mockResolvedValue(undefined);
  mocks.finish.mockResolvedValue(undefined);
});
test('只接受 reset 用途的验证码，成功后签发绑定账号版本的凭证', async () => {
  const secret = 's'.repeat(32);
  mocks.consume.mockImplementation(async args => {
    const hash = (purpose: string) => createHmac('sha256', secret).update(`${purpose}:${input.email}:123456`).digest('hex');
    expect(args.verifyHash(hash('reset'))).toBe(true);
    expect(args.verifyHash(hash('login'))).toBe(false);
    expect(args.verifyHash(hash('register'))).toBe(false);
    expect(args.verifyHash('invalid')).toBe(false);
    return { kind: 'valid', user: { id: 7, session_version: 2 } };
  });
  expect(await verifyResetEmail({ email: input.email, code: '123456' }, secret, config)).toEqual({ credential: input.credential, expiresIn: 600 });
  expect(mocks.issue).toHaveBeenCalledWith(input.email, { id: 7, session_version: 2 }, 'mock');
});
test('无效验证码不签发凭证，密钥未配置不查询数据库', async () => {
  await expect(verifyResetEmail({ email: input.email, code: '123456' }, '', config)).rejects.toMatchObject(ErrorMap.LOGIN_SERVICE_UNAVAILABLE);
  expect(mocks.consume).not.toHaveBeenCalled();
  mocks.consume.mockResolvedValue({ kind: 'invalid' });
  await expect(verifyResetEmail({ email: input.email, code: '123456' }, 's'.repeat(32), config)).rejects.toMatchObject(ErrorMap.REGISTER_CODE_INVALID);
  expect(mocks.issue).not.toHaveBeenCalled();
});
test('先检查凭证和账号版本，再哈希并按原版本更新密码', async () => {
  expect(await resetReaderPassword(input, 'mock')).toBe(7);
  expect(mocks.hash).toHaveBeenCalledWith(input.password, 12);
  expect(mocks.reader.mock.invocationCallOrder[0]).toBeLessThan(mocks.hash.mock.invocationCallOrder[0]);
  expect(mocks.replace).toHaveBeenCalledWith({ id: 7, email: input.email, sessionVersion: 2, passwordHash: 'new-hash' });
  expect(mocks.clear).toHaveBeenCalledWith('Alice', 'mock');
  expect(mocks.finish).toHaveBeenCalledWith(input.credential, 'owner', true, 'mock');
});
test.each([null, { id: 7, username: 'Alice', session_version: 3 }])('账号不可用或已改过密码，旧凭证不触发哈希 %j', async reader => {
  mocks.reader.mockResolvedValue(reader);
  await expect(resetReaderPassword(input, 'mock')).rejects.toMatchObject(ErrorMap.RESET_CREDENTIAL_INVALID);
  expect(mocks.hash).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
});
test('伪造、过期或正在使用的凭证不访问账号或哈希', async () => {
  mocks.acquire.mockResolvedValue(null);
  await expect(resetReaderPassword(input, 'mock')).rejects.toMatchObject(ErrorMap.RESET_CREDENTIAL_INVALID);
  expect(mocks.reader).not.toHaveBeenCalled();
  expect(mocks.hash).not.toHaveBeenCalled();
});
test('修改期间版本发生变化时不报告重置成功', async () => {
  mocks.replace.mockResolvedValue({ count: 0 });
  await expect(resetReaderPassword(input, 'mock')).rejects.toMatchObject(ErrorMap.RESET_CREDENTIAL_INVALID);
  expect(mocks.finish).toHaveBeenCalledWith(input.credential, 'owner', false, 'mock');
  expect(mocks.clear).not.toHaveBeenCalled();
});
test.each(['hash', 'replace'])('写入前 %s 失败释放自己的锁，允许重试', async stage => {
  mocks[stage].mockRejectedValue(new Error('operation failed'));
  await expect(resetReaderPassword(input, 'mock')).rejects.toThrow('operation failed');
  expect(mocks.finish).toHaveBeenCalledWith(input.credential, 'owner', false, 'mock');
});
test('数据库成功而 Redis 清理失败仍返回成功，旧版本凭证随后被拒绝', async () => {
  mocks.clear.mockRejectedValue(new Error('redis unavailable'));
  mocks.finish.mockRejectedValue(new Error('redis unavailable'));
  expect(await resetReaderPassword(input, 'mock')).toBe(7);
  mocks.reader.mockResolvedValue({ id: 7, username: 'Alice', session_version: 3 });
  await expect(resetReaderPassword(input, 'mock')).rejects.toMatchObject(ErrorMap.RESET_CREDENTIAL_INVALID);
  expect(mocks.replace).toHaveBeenCalledTimes(1);
});
test.each(['short', 'Abc123中文', 'Abc123。'])('不合规密码在申请凭证锁前拒绝 %s', async password => {
  await expect(resetReaderPassword({ ...input, password }, 'mock')).rejects.toThrow();
  expect(mocks.acquire).not.toHaveBeenCalled();
});

test('实际 bcrypt 哈希只接受重置后的密码，旧密码不再匹配', async () => {
  const { default: bcrypt } = await vi.importActual<{ default: typeof import('bcrypt') }>('bcrypt');
  mocks.hash.mockImplementation((value, rounds) => bcrypt.hash(value, rounds));
  await resetReaderPassword(input, 'mock');
  const stored = mocks.replace.mock.calls[0][0].passwordHash;
  expect(stored).not.toBe(input.password);
  expect(await bcrypt.compare(input.password, stored)).toBe(true);
  expect(await bcrypt.compare('{{SECRET_5elolxne}}', stored)).toBe(false);
});

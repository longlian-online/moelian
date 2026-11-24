import { createHash } from 'node:crypto';
import { beforeEach, expect, test, vi } from 'vitest';
import { acquireResetCredential, finishResetCredential, issueResetCredential } from '~/server/service/password-reset-credential';
const client = vi.hoisted(() => ({ set: vi.fn(), eval: vi.fn() }));
vi.mock('~/server/lib/redis', () => ({ getEmailCodeRedisClient: () => client }));
beforeEach(() => vi.resetAllMocks());
test('随机凭证与注册凭证分区，绑定邮箱哈希、读者和原会话版本', async () => {
  const credential = await issueResetCredential('reader@example.com', { id: 7, session_version: 2 }, 'mock');
  expect(credential).toMatch(/^[a-f0-9]{64}$/);
  const [key, value, mode, ttl] = client.set.mock.calls[0];
  expect(key).toBe(`moelian:reset:credential:${createHash('sha256').update(credential).digest('hex')}`);
  expect(key).not.toContain(credential);
  expect(value).not.toContain('reader@example.com');
  expect(JSON.parse(value)).toMatchObject({ readerId: 7, sessionVersion: 2 });
  expect([mode, ttl]).toEqual(['EX', 600]);
});
test('已验证的凭证只返回账号版本和本次锁的归属', async () => {
  client.eval.mockResolvedValue(JSON.stringify({ readerId: 7, sessionVersion: 2 }));
  expect(await acquireResetCredential('reader@example.com', 'a'.repeat(64), 'mock')).toEqual({
    readerId: 7, sessionVersion: 2, owner: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
});
test.each([null, 0, JSON.stringify({ readerId: 0, sessionVersion: 2 }), JSON.stringify({ readerId: 7, sessionVersion: -1 })])('拒绝缺失和损坏的凭证 %j', async value => {
  client.eval.mockResolvedValue(value);
  expect(await acquireResetCredential('reader@example.com', 'a'.repeat(64), 'mock')).toBeNull();
});
test('失败只释放自己的锁，成功才消费凭证', async () => {
  await finishResetCredential('a'.repeat(64), 'owner', false, 'mock');
  await finishResetCredential('a'.repeat(64), 'owner', true, 'mock');
  expect(client.eval.mock.calls[0].slice(-2)).toEqual(['owner', '0']);
  expect(client.eval.mock.calls[1].slice(-2)).toEqual(['owner', '1']);
});

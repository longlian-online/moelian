import { beforeEach, expect, test, vi } from 'vitest';
import { createHash } from 'node:crypto';
const mocks = vi.hoisted(() => ({ set: vi.fn(), eval: vi.fn() }));
vi.mock('~/server/service/email-code-rate-limit', () => ({ getEmailCodeRedisClient: () => mocks }));
import { issueRegistrationCredential, acquireRegistrationCredential, finishRegistrationCredential } from '~/server/service/registration-credential';
beforeEach(() => vi.resetAllMocks());
test('随机256位凭证只以哈希存储，邮箱也哈希绑定且10分钟过期', async () => {
 const first = await issueRegistrationCredential('alice@example.com', 'mock');
 const second = await issueRegistrationCredential('alice@example.com', 'mock');
 expect(first).toMatch(/^[a-f0-9]{64}$/); expect(first).not.toBe(second);
 expect(mocks.set).toHaveBeenCalledWith(`moelian:register:credential:${createHash('sha256').update(first).digest('hex')}`, createHash('sha256').update('alice@example.com').digest('hex'), 'EX', 600);
 expect(JSON.stringify(mocks.set.mock.calls)).not.toContain(first);
});
test('锁检查邮箱绑定、原剩余TTL及NX，失败不返回锁所有权', async () => {
 mocks.eval.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
 expect(await acquireRegistrationCredential('alice@example.com', 'a'.repeat(64), 'mock')).toBeNull();
 expect(await acquireRegistrationCredential('alice@example.com', 'a'.repeat(64), 'mock')).toMatch(/^[a-f0-9]{64}$/);
 const script = mocks.eval.mock.calls[0][0];
 expect(script).toContain("redis.call('PTTL'"); expect(script).toContain("'NX'"); expect(script).toContain('~= ARGV[1]');
});
test('成功消费和失败释放均原子比较锁所有者，失败不删除凭证', async () => {
 await finishRegistrationCredential('a'.repeat(64), 'owner', false, 'mock');
 expect(mocks.eval.mock.calls[0][0]).toContain("if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end");
 expect(mocks.eval.mock.calls[0].slice(-2)).toEqual(['owner', '0']);
 await finishRegistrationCredential('a'.repeat(64), 'owner', true, 'mock');
 expect(mocks.eval.mock.calls[1].slice(-2)).toEqual(['owner', '1']);
});

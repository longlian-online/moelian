import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ eval: vi.fn(), del: vi.fn(), warn: vi.fn() }));
vi.mock('~/server/lib/winston', () => ({ default: { warn: mocks.warn } }));
vi.mock('ioredis', () => ({
  default: class {
    on = vi.fn();
    eval = mocks.eval;
    del = mocks.del;
  },
}));
import { reserveEmailCode, commitEmailCode, releaseEmailCode } from '~/server/service/email-code-rate-limit';

const config = {
  redisUrl: 'redis://test-only', cooldownSeconds: 60, codeTtlSeconds: 600, dailyLimit: 10,
};
const email = 'Reader@Example.com';

beforeEach(() => vi.resetAllMocks());

test.each([
  [0, 'reserved'], [1, 'cooldown'], [3, 'daily_limit'],
])('预留返回 %s 时映射为 %s', async (result, expected) => {
  mocks.eval.mockResolvedValue(result);
  expect(await reserveEmailCode('login', email, 'token', config)).toBe(expected);
});

test('次数上限从配置传入，邮箱不会出现在键名中', async () => {
  mocks.eval.mockResolvedValue(0);
  await reserveEmailCode('login', email, 'token', { ...config, dailyLimit: 20 });
  expect(mocks.eval.mock.calls[0].slice(-3)).toEqual([60, 20, 'token']);
  expect(JSON.stringify(mocks.eval.mock.calls[0])).not.toContain(email);
});

test('预留未知返回值不能被当成成功', async () => {
  mocks.eval.mockResolvedValue(null);
  await expect(reserveEmailCode('login', email, 'token', config)).rejects.toThrow('登录服务暂时不可用');
});

test('提交成功才返回成功', async () => {
  mocks.eval.mockResolvedValue(1);
  await expect(commitEmailCode('login', email, 'token', config)).resolves.toBeUndefined();
  expect(mocks.eval.mock.calls[0].slice(-4)).toEqual([60, 600, 86400, 'token']);
});

test('预留过期或 token 不匹配时明确报错', async () => {
  mocks.eval.mockResolvedValue(0);
  await expect(commitEmailCode('login', email, 'old-token', config)).rejects.toThrow('登录服务暂时不可用');
});

test('Redis 连接错误向调用方传播', async () => {
  mocks.eval.mockRejectedValue(new Error('test connection failure'));
  await expect(commitEmailCode('login', email, 'token', config)).rejects.toThrow('登录服务暂时不可用');
});

test('释放使用单条原子比较删除脚本，不直接删除其他请求的预留', async () => {
  mocks.eval.mockResolvedValue(0);
  await releaseEmailCode('login', email, 'old-token', config);
  const [script, count, key, token] = mocks.eval.mock.calls[0];
  expect(script).toContain("redis.call('GET', KEYS[1]) == ARGV[1]");
  expect(script).toContain("redis.call('DEL', KEYS[1])");
  expect(count).toBe(1);
  expect(key).toContain('reservation:login:');
  expect(token).toBe('old-token');
  expect(mocks.del).not.toHaveBeenCalled();
});

test.each([NaN, Infinity, 0, -1, 1.5])('非法数字配置 %s 在调用 Redis 前拒绝', async (value) => {
  for (const field of ['cooldownSeconds', 'codeTtlSeconds', 'dailyLimit']) {
    await expect(reserveEmailCode('login', email, 'token', { ...config, [field]: value })).rejects.toThrow('登录服务暂时不可用');
  }
  expect(mocks.eval).not.toHaveBeenCalled();
});

test('Redis 地址未配置时拒绝', async () => {
  await expect(reserveEmailCode('login', email, 'token', { ...config, redisUrl: '' })).rejects.toThrow('登录服务暂时不可用');
});

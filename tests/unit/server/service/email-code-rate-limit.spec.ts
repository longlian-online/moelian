import { beforeEach, expect, test, vi } from 'vitest';
import { reserveEmailCode, commitEmailCode, releaseEmailCode } from '~/server/service/email-code-rate-limit';

const mocks = vi.hoisted(() => ({ eval: vi.fn(), del: vi.fn(), warn: vi.fn() }));
vi.mock('~/server/lib/winston', () => ({ default: { warn: mocks.warn } }));
vi.mock('ioredis', () => ({
  default: class {
    on = vi.fn();
    eval = mocks.eval;
    del = mocks.del;
  },
}));

const config = {
  redisUrl: 'redis://test-only', cooldownSeconds: 60, codeTtlSeconds: 600,
};
const email = 'Reader@Example.com';

beforeEach(() => vi.resetAllMocks());

test.each([
  [0, 'reserved'], [1, 'cooldown'],
])('预留返回 %s 时映射为 %s', async (result, expected) => {
  mocks.eval.mockResolvedValue(result);
  expect(await reserveEmailCode('login', email, 'token', config)).toBe(expected);
});

test('每次冷却结束后可继续预留，包括同一天的第 11 次', async () => {
  let now = 0;
  const entries = new Map<string, { value: string; until: number }>();
  const get = (key: string) => {
    const entry = entries.get(key);
    return entry && entry.until > now ? entry.value : undefined;
  };
  // 用虚拟秒钟模拟各个原子 eval 的键与 TTL；同时检查 Lua 的关键条件。
  mocks.eval.mockImplementation((script, count, ...args) => {
    const [cooldown, second, reservation] = args;
    expect(args.slice(0, count).join()).not.toContain(email);
    if (count === 2) {
      expect(script).toContain("redis.call('EXISTS', KEYS[1])");
      expect(script).toContain("redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[1], 'NX')");
      if (get(cooldown) || get(second)) return 1;
      entries.set(second, { value: args[3], until: now + args[2] });
      return 0;
    }
    if (count === 1) {
      if (get(cooldown) === second) entries.delete(cooldown);
      return 0;
    }
    expect(count).toBe(3);
    expect(script).toContain("redis.call('GET', KEYS[3]) ~= ARGV[3]");
    if (get(reservation) !== args[5]) return 0;
    entries.set(cooldown, { value: '1', until: now + args[3] });
    entries.set(second, { value: '1', until: now + args[4] });
    entries.delete(reservation);
    return 1;
  });
  const reserve = (token: string, purpose = 'login') => reserveEmailCode(purpose, email, token, config);
  for (let i = 0; i < 11; i++) {
    const token = `owner-${i}`;
    expect(await Promise.all([reserve(token), reserve('other')])).toEqual(['reserved', 'cooldown']);
    await releaseEmailCode('login', email, 'other', config);
    await expect(commitEmailCode('login', email, 'other', config)).rejects.toThrow();
    expect(await reserve('other')).toBe('cooldown');
    await commitEmailCode('login', email, token, config);
    now += 59;
    expect(await reserve('early')).toBe('cooldown');
    expect(await reserve('reg', 'register')).toBe('reserved');
    await releaseEmailCode('register', email, 'reg', config);
    now++;
  }
});

test('预留未知返回值不能被当成成功', async () => {
  mocks.eval.mockResolvedValue(null);
  await expect(reserveEmailCode('login', email, 'token', config)).rejects.toThrow('登录服务暂时不可用');
});

test('提交成功才返回成功', async () => {
  mocks.eval.mockResolvedValue(1);
  await expect(commitEmailCode('login', email, 'token', config)).resolves.toBeUndefined();
  expect(mocks.eval.mock.calls[0].slice(-3)).toEqual([60, 600, 'token']);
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
  for (const field of ['cooldownSeconds', 'codeTtlSeconds']) {
    await expect(reserveEmailCode('login', email, 'token', { ...config, [field]: value })).rejects.toThrow('登录服务暂时不可用');
  }
  expect(mocks.eval).not.toHaveBeenCalled();
});

test('Redis 地址未配置时拒绝', async () => {
  await expect(reserveEmailCode('login', email, 'token', { ...config, redisUrl: '' })).rejects.toThrow('登录服务暂时不可用');
});

import { beforeEach, expect, test, vi } from 'vitest';
const mockRedis = vi.hoisted(() => ({ eval: vi.fn() }));
vi.mock('~/server/service/email-code-rate-limit', () => ({ getEmailCodeRedisClient: () => mockRedis }));
import { checkReaderPasswordLimit, recordReaderPasswordFailure, clearReaderPasswordFailures } from '~/server/service/reader-password-rate-limit';
import { ErrorMap } from '~/shared/errors';
const config = { redisUrl: 'redis://mock', windowSeconds: 900, maxAttempts: 5, lockSeconds: 900 };
let now: number;
let state: Map<string, { count: number; version: string; expires: number }>;
let locks: Map<string, number>;

beforeEach(() => {
  now = 0;
  state = new Map();
  locks = new Map();
  mockRedis.eval.mockReset();
  // Model Redis's serial execution and expiry; script contract checked below.
  mockRedis.eval.mockImplementation(async (script, _number, key, lock, ...args) => {
    if ((state.get(key)?.expires ?? Infinity) <= now) state.delete(key);
    if ((locks.get(lock) ?? 0) <= now) locks.delete(lock);
    if (script.includes('HINCRBY')) {
      if (locks.has(lock)) return 1;
      const value = state.get(key) ?? { count: 0, version: '', expires: now + Number(args[0]) };
      value.count++;
      value.version = args[3];
      state.set(key, value);
      if (value.count >= Number(args[1])) {
        state.delete(key);
        locks.set(lock, now + Number(args[2]));
        return 1;
      }
      return 0;
    }
    if (script.includes('DEL')) {
      if (locks.has(lock)) return 1;
      if ((state.get(key)?.version ?? '') === args[0]) state.delete(key);
      return 0;
    }
    return locks.has(lock) ? 'locked' : state.get(key)?.version ?? '';
  });
});

test('并发五次失败原子累计，第五次锁定，十五分钟后解锁', async () => {
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => recordReaderPasswordFailure('Alice', config)));
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
  await expect(checkReaderPasswordLimit('Alice', config)).rejects.toMatchObject(ErrorMap.READER_PASSWORD_RATE_LIMITED);
  now = 899;
  await expect(checkReaderPasswordLimit('Alice', config)).rejects.toMatchObject(ErrorMap.READER_PASSWORD_RATE_LIMITED);
  now = 900;
  expect(await checkReaderPasswordLimit('Alice', config)).toBe('');
});
test('大小写隔离、键不包含明文用户名，不接受 IP 参数', async () => {
  await recordReaderPasswordFailure('Alice', config);
  expect(await checkReaderPasswordLimit('alice', config)).toBe('');
  expect(await checkReaderPasswordLimit('Alice', config)).not.toBe('');
  expect(mockRedis.eval.mock.calls[0][2]).not.toContain('Alice');
});
test('窗口从第一次失败起计算，过期后重新累计', async () => {
  await recordReaderPasswordFailure('Alice', config);
  now = 900;
  expect(await checkReaderPasswordLimit('Alice', config)).toBe('');
});
test('成功清除已观察的失败，不能清除并发失败或绕过并发锁定', async () => {
  await recordReaderPasswordFailure('Alice', config);
  const version = await checkReaderPasswordLimit('Alice', config);
  await clearReaderPasswordFailures('Alice', version, config);
  expect(await checkReaderPasswordLimit('Alice', config)).toBe('');
  await recordReaderPasswordFailure('Alice', config);
  const old = await checkReaderPasswordLimit('Alice', config);
  await recordReaderPasswordFailure('Alice', config);
  await clearReaderPasswordFailures('Alice', old, config);
  expect(await checkReaderPasswordLimit('Alice', config)).not.toBe(old);
  await recordReaderPasswordFailure('Alice', config);
  await recordReaderPasswordFailure('Alice', config);
  await expect(recordReaderPasswordFailure('Alice', config)).rejects.toMatchObject(ErrorMap.READER_PASSWORD_RATE_LIMITED);
  await expect(clearReaderPasswordFailures('Alice', old, config)).rejects.toMatchObject(ErrorMap.READER_PASSWORD_RATE_LIMITED);
});
test('Lua 使用单次原子递增、首次过期、唯一版本比较删除', async () => {
  await recordReaderPasswordFailure('Alice', config);
  const script = mockRedis.eval.mock.calls[0][0];
  expect(script).toContain("redis.call('HINCRBY'");
  expect(script).toContain('if count == 1 then');
  expect(mockRedis.eval.mock.calls[0].slice(-4, -1)).toEqual(['900', '5', '900']);
  await clearReaderPasswordFailures('Alice', 'old', config);
  expect(mockRedis.eval.mock.calls[1][0]).toContain("'version') or '') == ARGV[1]");
});
test('Redis 故障/异常结果/非法配置 fail closed，不泄露错误', async () => {
  mockRedis.eval.mockRejectedValue(new Error('redis://user:SECRET@host'));
  for (const operation of [() => checkReaderPasswordLimit('Alice', config), () => recordReaderPasswordFailure('Alice', config), () => clearReaderPasswordFailures('Alice', '', config)]) {
    await expect(operation()).rejects.toMatchObject(ErrorMap.LOGIN_SERVICE_UNAVAILABLE);
  }
  mockRedis.eval.mockResolvedValue(null);
  await expect(checkReaderPasswordLimit('Alice', config)).rejects.toMatchObject(ErrorMap.LOGIN_SERVICE_UNAVAILABLE);
  await expect(checkReaderPasswordLimit('Alice', { ...config, maxAttempts: 0 })).rejects.toMatchObject(ErrorMap.LOGIN_SERVICE_UNAVAILABLE);
});

import { createHash, randomUUID } from 'node:crypto';
import { getEmailCodeRedisClient } from '~/server/lib/redis';
import { LOGIN_SERVICE_UNAVAILABLE, READER_PASSWORD_RATE_LIMITED } from '~/server/types/business_exception';

export type ReaderPasswordRateLimitConfig = {
  redisUrl: string;
  windowSeconds: number;
  maxAttempts: number;
  lockSeconds: number;
};

function keys(username: string) {
  // Do not normalize case or include the username/IP in Redis keys.
  const identity = createHash('sha256').update(username).digest('hex');
  return [`moelian:reader-password:{${identity}}:failures`, `moelian:reader-password:{${identity}}:lock`];
}

export async function clearReaderPasswordLimit(username: string, redisUrl: string): Promise<void> {
  await getEmailCodeRedisClient(redisUrl).del(...keys(username));
}

async function run(username: string, config: ReaderPasswordRateLimitConfig, script: string, ...args: string[]) {
  try {
    if (!config.redisUrl || [config.windowSeconds, config.maxAttempts, config.lockSeconds]
      .some(value => !Number.isSafeInteger(value) || value < 1)) throw new Error('Invalid config');
    return await getEmailCodeRedisClient(config.redisUrl).eval(script, 2, ...keys(username), ...args);
  } catch {
    // Redis errors can contain connection credentials; never propagate/log them.
    throw new LOGIN_SERVICE_UNAVAILABLE();
  }
}

export async function checkReaderPasswordLimit(username: string, config: ReaderPasswordRateLimitConfig): Promise<string> {
  const result = await run(username, config, `
    if redis.call('EXISTS', KEYS[2]) == 1 then return 'locked' end
    return redis.call('HGET', KEYS[1], 'version') or ''`);
  if (result === 'locked') throw new READER_PASSWORD_RATE_LIMITED();
  if (typeof result !== 'string') throw new LOGIN_SERVICE_UNAVAILABLE();
  return result;
}

export async function recordReaderPasswordFailure(username: string, config: ReaderPasswordRateLimitConfig): Promise<void> {
  const result = await run(username, config, `
    if redis.call('EXISTS', KEYS[2]) == 1 then return 1 end
    local count = redis.call('HINCRBY', KEYS[1], 'count', 1)
    redis.call('HSET', KEYS[1], 'version', ARGV[4])
    if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
    if count >= tonumber(ARGV[2]) then
      redis.call('SET', KEYS[2], '1', 'EX', ARGV[3])
      redis.call('DEL', KEYS[1])
      return 1
    end
    return 0`, String(config.windowSeconds), String(config.maxAttempts), String(config.lockSeconds), randomUUID());
  if (result === 1) throw new READER_PASSWORD_RATE_LIMITED();
  if (result !== 0) throw new LOGIN_SERVICE_UNAVAILABLE();
}

export async function clearReaderPasswordFailures(username: string, version: string, config: ReaderPasswordRateLimitConfig): Promise<void> {
  // Compare a unique revision, not the count (ABA-safe). A concurrent failure is
  // retained; an already established lock cannot be bypassed by an in-flight success.
  const result = await run(username, config, `
    if redis.call('EXISTS', KEYS[2]) == 1 then return 1 end
    if (redis.call('HGET', KEYS[1], 'version') or '') == ARGV[1] then
      redis.call('DEL', KEYS[1])
    end
    return 0`, version);
  if (result === 1) throw new READER_PASSWORD_RATE_LIMITED();
  if (result !== 0) throw new LOGIN_SERVICE_UNAVAILABLE();
}

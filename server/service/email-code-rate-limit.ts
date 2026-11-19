import Redis from 'ioredis';
import { createHash } from 'node:crypto';
import logger from '~/server/lib/winston';
import { LOGIN_SERVICE_UNAVAILABLE } from '~/server/types/business_exception';

export type EmailCodeRateLimitConfig = {
  redisUrl: string;
  cooldownSeconds: number;
  codeTtlSeconds: number;
  dailyLimit: number;
};

type ReservationResult = 'reserved' | 'cooldown' | 'daily_limit';
const reservationTtlSeconds = 60;
const clients = new Map<string, Redis>();

function keyPart(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function getEmailCodeRedisClient(redisUrl: string): Redis {
  let client = clients.get(redisUrl);
  if (!client) {
    client = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
    // Errors may include credentials: only log a constant message.
    client.on('error', () => logger.warn('登录 Redis 连接不可用'));
    clients.set(redisUrl, client);
  }
  return client;
}

const getClient = getEmailCodeRedisClient;

async function redisOperation<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); } catch { throw new LOGIN_SERVICE_UNAVAILABLE(); }
}

function keys(purpose: string, email: string) {
  const identity = `${purpose}:${keyPart(email)}`;
  return {
    cooldown: `moelian:email-code:cooldown:${identity}`,
    active: `moelian:email-code:active:${identity}`,
    daily: `moelian:email-code:daily:${identity}`,
    reservation: `moelian:email-code:reservation:${identity}`,
  };
}

function assertConfig(config: EmailCodeRateLimitConfig): void {
  const values = [config.cooldownSeconds, config.codeTtlSeconds, config.dailyLimit];
  if (!config.redisUrl || values.some(value => !Number.isSafeInteger(value) || value < 1)) {
    throw new LOGIN_SERVICE_UNAVAILABLE();
  }
}

export async function reserveEmailCode(
  purpose: string, email: string, token: string, config: EmailCodeRateLimitConfig,
): Promise<ReservationResult> {
  assertConfig(config);
  const client = getClient(config.redisUrl);
  const { cooldown, active, daily, reservation } = keys(purpose, email);
  const result = await redisOperation(() => client.eval(
    `if redis.call('EXISTS', KEYS[1]) == 1 then return 1 end
     local count = tonumber(redis.call('GET', KEYS[3]) or '0')
     if count >= tonumber(ARGV[2]) then return 3 end
     if redis.call('SET', KEYS[4], ARGV[3], 'EX', ARGV[1], 'NX') == false then return 1 end
     return 0`,
    4, cooldown, active, daily, reservation,
    reservationTtlSeconds, config.dailyLimit, token,
  ));
  if (result === 1) return 'cooldown';
  if (result === 3) return 'daily_limit';
  if (result === 0) return 'reserved';
  throw new LOGIN_SERVICE_UNAVAILABLE();
}

export async function commitEmailCode(
  purpose: string, email: string, token: string, config: EmailCodeRateLimitConfig,
): Promise<void> {
  assertConfig(config);
  const client = getClient(config.redisUrl);
  const { cooldown, active, daily, reservation } = keys(purpose, email);
  const result = await redisOperation(() => client.eval(
    `if redis.call('GET', KEYS[4]) ~= ARGV[4] then return 0 end
     redis.call('SET', KEYS[1], '1', 'EX', ARGV[1])
     redis.call('SET', KEYS[2], '1', 'EX', ARGV[2])
     local count = redis.call('INCR', KEYS[3])
     if count == 1 then redis.call('EXPIRE', KEYS[3], ARGV[3]) end
     redis.call('DEL', KEYS[4])
     return 1`,
    4, cooldown, active, daily, reservation,
    config.cooldownSeconds, config.codeTtlSeconds, 86_400, token,
  ));
  if (result !== 1) {
    throw new LOGIN_SERVICE_UNAVAILABLE();
  }
}

export async function releaseEmailCode(
  purpose: string, email: string, token: string, config: EmailCodeRateLimitConfig,
): Promise<void> {
  assertConfig(config);
  // 必须原子比较并删除，避免旧请求释放新请求的预留。
  await redisOperation(() => getClient(config.redisUrl).eval(
    `if redis.call('GET', KEYS[1]) == ARGV[1] then
       return redis.call('DEL', KEYS[1])
     end
     return 0`,
    1, keys(purpose, email).reservation, token,
  ));
}

export async function consumeEmailCode(
  purpose: string, email: string, config: EmailCodeRateLimitConfig,
): Promise<void> {
  assertConfig(config);
  const active = keys(purpose, email).active;
  await redisOperation(() => getClient(config.redisUrl).del(active));
}

/**
 * 邮箱发码按「用途 + 邮箱」限流：先预留，邮件发出且新码入库后才开始重发冷却。
 * Redis 管理发送状态；验证码是否正确、过期或已使用，由数据库验码流程判断。
 */
import { createHash } from 'node:crypto';
import { getEmailCodeRedisClient as getClient } from '~/server/lib/redis';
import { reserveScript, commitScript, releaseScript } from './email-code-scripts';
import { LOGIN_SERVICE_UNAVAILABLE } from '~/server/types/business_exception';

export type EmailCodeRateLimitConfig = {
  redisUrl: string;
  /** 成功发码后，同一邮箱为同一用途再次申请验证码前需等待的秒数。 */
  cooldownSeconds: number;
  /** Redis 有效码标记的存活秒数；不能仅凭标记存在就通过验码。 */
  codeTtlSeconds: number;
};

type ReservationResult = 'reserved' | 'cooldown';
// 预留从申请发送时计时，防止请求中断后一直占用；它不是成功发送后的冷却时间。
export const emailCodeReservationTtlSeconds = 60;

function keyPart(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function keys(purpose: string, email: string) {
  const identity = `${purpose}:${keyPart(email)}`;
  return {
    cooldown: `moelian:email-code:cooldown:${identity}`,
    active: `moelian:email-code:active:${identity}`,
    reservation: `moelian:email-code:reservation:${identity}`,
  };
}

function assertConfig(config: EmailCodeRateLimitConfig): void {
  const values = [config.cooldownSeconds, config.codeTtlSeconds];
  if (!config.redisUrl || values.some(value => !Number.isSafeInteger(value) || value < 1)) {
    throw new LOGIN_SERVICE_UNAVAILABLE();
  }
}

// 复用连接，但每次按用途和邮箱计算键，避免并发请求共享错误的状态。
async function withEmailCodeRedis<T>(
  purpose: string, email: string, config: EmailCodeRateLimitConfig,
  operation: (client: ReturnType<typeof getClient>, emailKeys: ReturnType<typeof keys>) => Promise<T>,
): Promise<T> {
  assertConfig(config);
  try {
    return await operation(getClient(config.redisUrl), keys(purpose, email));
  } catch {
    throw new LOGIN_SERVICE_UNAVAILABLE();
  }
}

// 发信前短暂预留，既阻止重复发送，也让中断的请求自动解锁。
export async function reserveEmailCode(
  purpose: string, email: string, token: string, config: EmailCodeRateLimitConfig,
): Promise<ReservationResult> {
  const result = await withEmailCodeRedis(purpose, email, config, (client, { cooldown, reservation }) => client.eval(
    reserveScript,
    2, cooldown, reservation, emailCodeReservationTtlSeconds, token,
  ));
  if (result === 1) return 'cooldown';
  if (result === 0) return 'reserved';
  throw new LOGIN_SERVICE_UNAVAILABLE();
}

// 发信成功后才启动冷却和有效期，避免失败的发送占用冷却窗口。
export async function commitEmailCode(
  purpose: string, email: string, token: string, config: EmailCodeRateLimitConfig,
): Promise<void> {
  const result = await withEmailCodeRedis(purpose, email, config, (client, { cooldown, active, reservation }) => client.eval(
    commitScript,
    3, cooldown, active, reservation, config.cooldownSeconds, config.codeTtlSeconds, token,
  ));
  if (result !== 1) {
    throw new LOGIN_SERVICE_UNAVAILABLE();
  }
}

export async function releaseEmailCode(
  purpose: string, email: string, token: string, config: EmailCodeRateLimitConfig,
): Promise<void> {
  // 必须原子比较并删除，避免旧请求释放新请求的预留。
  await withEmailCodeRedis(purpose, email, config, (client, { reservation }) => client.eval(
    releaseScript, 1, reservation, token,
  ));
}

// 数据库验码并消费成功后，只删除 Redis 的 active 标记，不解除重发冷却。
export async function consumeEmailCode(
  purpose: string, email: string, config: EmailCodeRateLimitConfig,
): Promise<void> {
  await withEmailCodeRedis(purpose, email, config, (client, { active }) => client.del(active));
}

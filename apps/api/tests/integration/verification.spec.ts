import { randomUUID } from 'node:crypto';

import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { VerificationStoreService } from '#modules/verification/verification-store.service.ts';
import {
  VERIFICATION_EMAIL_DAILY_LIMIT,
  VERIFICATION_EMAIL_DAILY_WINDOW_SECONDS,
  VERIFICATION_GLOBAL_DAILY_LIMIT,
  VERIFICATION_GLOBAL_DAILY_WINDOW_SECONDS,
  VERIFICATION_GLOBAL_HOURLY_LIMIT,
  VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS,
  VERIFICATION_MAX_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
} from '#modules/verification/verification.constants.ts';
import type { VerificationPurpose } from '#modules/verification/verification.constants.ts';

const TEST_REDIS_URL = process.env.API_TEST_REDIS_URL?.trim();
const NOW = Date.parse('2026-12-16T18:00:00+08:00');
const address = () => `${randomUUID()}@example.com`;

const quotaCases = [
  {
    key: 'email',
    limit: VERIFICATION_EMAIL_DAILY_LIMIT,
    windowSeconds: VERIFICATION_EMAIL_DAILY_WINDOW_SECONDS,
    reason: 'quota',
  },
  {
    key: 'hour',
    limit: VERIFICATION_GLOBAL_HOURLY_LIMIT,
    windowSeconds: VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS,
    reason: 'quota',
  },
  {
    key: 'day',
    limit: VERIFICATION_GLOBAL_DAILY_LIMIT,
    windowSeconds: VERIFICATION_GLOBAL_DAILY_WINDOW_SECONDS,
    reason: 'daily_limit',
  },
] as const;

describe.runIf(Boolean(TEST_REDIS_URL))('Redis 集成测试：验证码预留、确认与核销', () => {
  const prefix = `moelian-it-verification-${randomUUID()}`;
  let redis: Redis;
  let peer: Redis;

  beforeAll(() => {
    if (TEST_REDIS_URL) {
      redis = new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: 1 });
      peer = redis.duplicate();
    }
  });

  afterAll(async () => {
    try {
      let cursor = '0';
      do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}:*`, 'COUNT', 100);
        if (keys.length) await redis.unlink(...keys);
        cursor = next;
      } while (cursor !== '0');
    } finally {
      redis.disconnect();
      peer.disconnect();
    }
  });

  const setup = () => {
    const email = address();
    const keyPrefix = `${prefix}:${randomUUID()}`;
    const config = { redis: { keyPrefix, url: TEST_REDIS_URL } } as AppConfigService;
    const store = new VerificationStoreService(config, redis);
    const other = new VerificationStoreService(config, peer);
    const quota = `${keyPrefix}:user:v:quota`;
    const keys = {
      email: `${quota}:email:${email}`,
      hour: `${quota}:global:1h`,
      day: `${quota}:global:2026-12-16`,
      tomorrow: `${quota}:global:2026-12-17`,
    };

    const reserve = async (purpose: VerificationPurpose, recipient = email, nowMs = NOW) => {
      const result = await store.acquireSendSlot(purpose, recipient, true, nowMs);
      if (!result.allowed) throw new Error(`验证码预留失败：${result.reason}`);
      return result.slot;
    };

    return { store, other, email, keys, reserve };
  };

  it('确认后才激活并扣减配额，重复确认或释放不影响冷却与并发单次核销', async () => {
    const { store, other, email, keys, reserve } = setup();
    const slot = await reserve('register');
    expect(await other.peekVerifyCode('register', email, 'sent')).toBe(false);
    expect(await redis.mget(keys.email, keys.hour, keys.day)).toEqual([null, null, null]);

    expect(await other.confirmSendSlot(slot, 'sent', NOW + 1000)).toBe(true);
    expect(await store.confirmSendSlot(slot, 'duplicate', NOW + 2000)).toBe(false);
    await store.releaseSendSlot(slot);
    expect(await store.acquireSendSlot('register', email, true, NOW + 2000)).toMatchObject({
      allowed: false,
      reason: 'cooldown',
    });
    expect(await redis.mget(keys.email, keys.hour, keys.day)).toEqual(['1', '1', '1']);
    for (const { key, windowSeconds } of quotaCases) {
      const ttl = await redis.ttl(keys[key]);
      expect(ttl).toBeGreaterThan(windowSeconds - 10);
      expect(ttl).toBeLessThanOrEqual(windowSeconds);
    }

    expect(await store.peekVerifyCode('register', email, 'sent')).toBe(true);
    const consumed = await Promise.all([
      store.verifyAndConsumeCode('register', email, 'sent'),
      other.verifyAndConsumeCode('register', email, 'sent'),
    ]);
    expect(consumed).toEqual(expect.arrayContaining([false, true]));
    expect(await store.peekVerifyCode('register', email, 'sent')).toBe(false);
  });

  it.each(quotaCases)(
    '$key 最后一个名额仅允许一个并发预留，重复释放旧请求不能归还新请求的名额',
    async ({ key, limit, windowSeconds, reason }) => {
      const { store, other, email, keys, reserve } = setup();
      const secondEmail = key === 'email' ? email : address();
      const remaining = windowSeconds / 2;
      await redis.set(keys[key], limit - 1, 'EX', remaining);
      const results = await Promise.all([
        store.acquireSendSlot('register', email, true, NOW),
        other.acquireSendSlot('reset_password', secondEmail, true, NOW),
      ]);
      expect(results).toContainEqual(expect.objectContaining({ allowed: false, reason }));
      const winner = results.find((result) => result.allowed);
      if (!winner) throw new Error('最后一个名额未能预留');
      expect(await redis.get(keys[key])).toBe(String(limit - 1));

      const old = winner.slot;
      await other.releaseSendSlot(old);
      const retry = await reserve(old.purpose, old.email);
      await store.releaseSendSlot(old);
      expect(await other.confirmSendSlot(old, 'late', NOW)).toBe(false);
      expect(await other.acquireSendSlot(old.purpose, old.email, true, NOW)).toMatchObject({
        allowed: false,
        reason: 'cooldown',
      });
      const competitor = [
        old.purpose === 'register' ? 'reset_password' : 'register',
        old.purpose === 'register' ? secondEmail : email,
        true,
        NOW,
      ] as const;
      expect(await other.acquireSendSlot(...competitor)).toMatchObject({ allowed: false, reason });
      expect(await store.confirmSendSlot(retry, 'retry', NOW)).toBe(true);
      expect(await other.peekVerifyCode(old.purpose, old.email, 'retry')).toBe(true);
      expect(await other.acquireSendSlot(...competitor)).toMatchObject({ allowed: false, reason });
      expect(await redis.get(keys[key])).toBe(String(limit));
      const ttl = await redis.ttl(keys[key]);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(remaining);
    },
  );

  it('预留满 30 秒即归还名额，迟到的成功回调无法激活过期验证码', async () => {
    const { other, email, keys, reserve } = setup();
    await redis.set(keys.hour, VERIFICATION_GLOBAL_HOURLY_LIMIT - 1, 'EX', 600);
    const expired = await reserve('register');
    const nextEmail = address();
    expect(await other.acquireSendSlot('register', nextEmail, true, NOW + 29_999)).toMatchObject({
      allowed: false,
      reason: 'quota',
    });
    const next = await reserve('register', nextEmail, NOW + 30_000);
    expect(await other.confirmSendSlot(expired, 'late', NOW + 30_000)).toBe(false);
    expect(await other.peekVerifyCode('register', email, 'late')).toBe(false);
    expect(await other.confirmSendSlot(next, 'next', NOW + 30_000)).toBe(true);
    expect(await redis.get(keys.hour)).toBe(String(VERIFICATION_GLOBAL_HOURLY_LIMIT));
  });

  it('跨零点确认计入预留当天，满额对未注册找回密码同样生效，次日恢复', async () => {
    const { store, other, email, keys, reserve } = setup();
    const midnight = Date.parse('2026-12-17T00:00:00+08:00');
    const unknown = address();
    await redis.set(keys.day, VERIFICATION_GLOBAL_DAILY_LIMIT - 1, 'EX', 3600);
    const last = await reserve('register', email, midnight - 1000);
    expect(
      await other.acquireSendSlot('reset_password', unknown, false, midnight - 1),
    ).toMatchObject({
      allowed: false,
      reason: 'daily_limit',
    });
    expect(await other.acquireSendSlot('reset_password', unknown, false, midnight)).toMatchObject({
      allowed: true,
    });
    const first = await reserve('reset_password', address(), midnight);
    expect(await other.confirmSendSlot(first, 'today', midnight)).toBe(true);
    expect(await store.confirmSendSlot(last, 'yesterday', midnight + 1)).toBe(true);
    expect(await redis.mget(keys.day, keys.tomorrow)).toEqual([
      String(VERIFICATION_GLOBAL_DAILY_LIMIT),
      '1',
    ]);
  });

  it('未注册邮箱找回密码只进入冷却，不占用最后一个发信名额', async () => {
    const { store, other, email, keys, reserve } = setup();
    await redis.set(keys.day, VERIFICATION_GLOBAL_DAILY_LIMIT - 1, 'EX', 3600);
    expect(await store.acquireSendSlot('reset_password', email, false, NOW)).toMatchObject({
      allowed: true,
    });
    const blocked = await other.acquireSendSlot('reset_password', email, false, NOW);
    if (blocked.allowed) throw new Error('未注册邮箱未进入冷却');
    expect(blocked.reason).toBe('cooldown');
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(VERIFICATION_RESEND_COOLDOWN_SECONDS);
    const last = await reserve('register', address());
    expect(await other.confirmSendSlot(last, 'sent', NOW)).toBe(true);
    expect(await redis.mget(keys.email, keys.hour, keys.day)).toEqual([
      null,
      '1',
      String(VERIFICATION_GLOBAL_DAILY_LIMIT),
    ]);
    expect(await store.acquireSendSlot('reset_password', address(), false, NOW)).toMatchObject({
      allowed: false,
      reason: 'daily_limit',
    });
  });

  it('作废同时阻止待发送码激活和已发送码核销，保留冷却且只计已发送配额', async () => {
    const { store, other, email, keys, reserve } = setup();
    const pending = await reserve('reset_password');
    const active = await reserve('register');
    expect(await store.confirmSendSlot(active, 'sent', NOW)).toBe(true);
    await other.invalidateCode('reset_password', email);
    expect(await store.confirmSendSlot(pending, 'late', NOW)).toBe(false);
    expect(await store.acquireSendSlot('reset_password', email, true, NOW)).toMatchObject({
      allowed: false,
      reason: 'cooldown',
    });
    expect(await store.peekVerifyCode('register', email, 'sent')).toBe(true);
    await other.invalidateCode('register', email);
    expect(await store.verifyAndConsumeCode('register', email, 'sent')).toBe(false);
    expect(await redis.mget(keys.email, keys.hour, keys.day)).toEqual(['1', '1', '1']);
  });

  it('重置密码预检与核销共用错误次数，达到上限后正确码也失效', async () => {
    const { store, other, email, reserve } = setup();
    const slot = await reserve('reset_password');
    expect(await store.confirmSendSlot(slot, 'sent', NOW)).toBe(true);
    for (let i = 1; i < VERIFICATION_MAX_ATTEMPTS; i += 1) {
      expect(await other.peekVerifyCode('reset_password', email, 'wrong')).toBe(false);
    }
    expect(await store.peekVerifyCode('reset_password', email, 'sent')).toBe(true);
    expect(await store.verifyAndConsumeCode('reset_password', email, 'wrong')).toBe(false);
    expect(await other.verifyAndConsumeCode('reset_password', email, 'sent')).toBe(false);
  });
});

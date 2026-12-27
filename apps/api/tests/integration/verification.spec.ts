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

describe.runIf(Boolean(TEST_REDIS_URL))('Redis 集成测试：验证码一阶段原子守卫与核销', () => {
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
    const scope = `${keyPrefix}:{user:v}`;
    const quota = `${scope}:quota`;
    const keys = {
      cooldown: (purpose: VerificationPurpose, recipient = email) =>
        `${scope}:${purpose}:${recipient}:cooldown`,
      email: `${quota}:email:${email}`,
      hour: `${quota}:global:1h`,
      day: `${quota}:global:2026-12-16`,
      tomorrow: `${quota}:global:2026-12-17`,
    };

    const acquire = async (purpose: VerificationPurpose, recipient = email, nowMs = NOW) => {
      const result = await store.acquireSendSlot(purpose, recipient, true, nowMs);
      if (!result.allowed) throw new Error(`验证码受理失败：${result.reason}`);
      return result.slot;
    };

    return { store, other, email, keyPrefix, keys, acquire };
  };

  it('受理即原子扣减配额，确认后才激活验证码，且所有键共享同槽 Hash Tag', async () => {
    const { store, other, email, keyPrefix, keys, acquire } = setup();
    const slot = await acquire('register');
    expect(await other.peekVerifyCode('register', email, 'sent')).toBe(false);
    expect(await redis.mget(keys.email, keys.hour, keys.day)).toEqual(['1', '1', '1']);
    for (const { key, windowSeconds } of quotaCases) {
      const ttl = await redis.ttl(keys[key]);
      expect(ttl).toBeGreaterThan(windowSeconds - 10);
      expect(ttl).toBeLessThanOrEqual(windowSeconds);
    }

    expect(await other.confirmSendSlot(slot, 'sent', NOW + 1000)).toBe(true);
    expect(await store.confirmSendSlot(slot, 'duplicate', NOW + 2000)).toBe(false);
    await store.releaseSendSlot(slot);
    expect(await store.acquireSendSlot('register', email, true, NOW + 2000)).toMatchObject({
      allowed: false,
      reason: 'cooldown',
    });
    expect(await redis.mget(keys.email, keys.hour, keys.day)).toEqual(['1', '1', '1']);

    // 校验全部落盘键共享 `{user:v}` Hash Tag，保证 Redis Cluster 下多键 Lua 无 CROSSSLOT。
    const createdKeys: Array<string> = [];
    let cursor = '0';
    do {
      const [next, batch] = await redis.scan(cursor, 'MATCH', `${keyPrefix}:*`, 'COUNT', 100);
      createdKeys.push(...batch);
      cursor = next;
    } while (cursor !== '0');
    expect(createdKeys.length).toBeGreaterThanOrEqual(5);
    expect(createdKeys.every((key) => key.includes('{user:v}'))).toBe(true);

    expect(await store.peekVerifyCode('register', email, 'sent')).toBe(true);
    const consumed = await Promise.all([
      store.verifyAndConsumeCode('register', email, 'sent'),
      other.verifyAndConsumeCode('register', email, 'sent'),
    ]);
    expect(consumed).toEqual(expect.arrayContaining([false, true]));
    expect(await store.peekVerifyCode('register', email, 'sent')).toBe(false);
  });

  it.each(quotaCases)(
    '$key 最后一个名额仅允许一个并发受理，重复释放旧槽位不能归还新请求的名额',
    async ({ key, limit, windowSeconds, reason }) => {
      const { store, other, email, keys, acquire } = setup();
      const secondEmail = key === 'email' ? email : address();
      const remaining = windowSeconds / 2;
      await redis.set(keys[key], limit - 1, 'EX', remaining);
      const results = await Promise.all([
        store.acquireSendSlot('register', email, true, NOW),
        other.acquireSendSlot('reset_password', secondEmail, true, NOW),
      ]);
      expect(results).toContainEqual(expect.objectContaining({ allowed: false, reason }));
      const winner = results.find((result) => result.allowed);
      if (!winner) throw new Error('最后一个名额未能受理');
      expect(await redis.get(keys[key])).toBe(String(limit));

      const old = winner.slot;
      await other.releaseSendSlot(old);
      expect(await redis.get(keys[key])).toBe(String(limit - 1));

      const retry = await acquire(old.purpose, old.email);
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

  it('冷却键失效后迟到回调既不能激活旧码也不能回滚新请求配额', async () => {
    const { other, email, keys, acquire } = setup();
    const expired = await acquire('register');
    await redis.del(keys.cooldown('register'));
    const next = await acquire('register');

    expect(await other.confirmSendSlot(expired, 'late', NOW)).toBe(false);
    await other.releaseSendSlot(expired);
    expect(await other.peekVerifyCode('register', email, 'late')).toBe(false);
    expect(await other.confirmSendSlot(next, 'next', NOW)).toBe(true);
    expect(await other.peekVerifyCode('register', email, 'next')).toBe(true);
    expect(await redis.get(keys.email)).toBe('2');
  });

  it('跨零点受理按申请当天入账，满额对未注册找回密码同样生效，次日恢复', async () => {
    const { store, other, email, keys, acquire } = setup();
    const midnight = Date.parse('2026-12-17T00:00:00+08:00');
    const unknown = address();
    await redis.set(keys.day, VERIFICATION_GLOBAL_DAILY_LIMIT - 1, 'EX', 3600);
    const last = await acquire('register', email, midnight - 1000);
    expect(
      await other.acquireSendSlot('reset_password', unknown, false, midnight - 1),
    ).toMatchObject({
      allowed: false,
      reason: 'daily_limit',
    });
    expect(await other.acquireSendSlot('reset_password', unknown, false, midnight)).toMatchObject({
      allowed: true,
    });
    const first = await acquire('reset_password', address(), midnight);
    expect(await other.confirmSendSlot(first, 'today', midnight)).toBe(true);
    expect(await store.confirmSendSlot(last, 'yesterday', midnight + 1)).toBe(true);
    expect(await redis.mget(keys.day, keys.tomorrow)).toEqual([
      String(VERIFICATION_GLOBAL_DAILY_LIMIT),
      '1',
    ]);
  });

  it('未注册邮箱找回密码只进入冷却，不占用发信配额，释放时不误减计数器', async () => {
    const { store, other, email, keys, acquire } = setup();
    await redis.set(keys.day, VERIFICATION_GLOBAL_DAILY_LIMIT - 1, 'EX', 3600);
    const silent = await store.acquireSendSlot('reset_password', email, false, NOW);
    expect(silent).toMatchObject({ allowed: true });
    const blocked = await other.acquireSendSlot('reset_password', email, false, NOW);
    if (blocked.allowed) throw new Error('未注册邮箱未进入冷却');
    expect(blocked.reason).toBe('cooldown');
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(VERIFICATION_RESEND_COOLDOWN_SECONDS);

    // 若静默槽因二次预检失败被释放，仅清理冷却键而不扣减既有全站日配额。
    if (!silent.allowed) throw new Error('静默槽位未受理');
    await store.releaseSendSlot(silent.slot);
    expect(await redis.get(keys.day)).toBe(String(VERIFICATION_GLOBAL_DAILY_LIMIT - 1));

    const last = await acquire('register', address());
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

  it('作废同时阻止待发送码激活和已发送码核销，保留冷却并保留已扣配额', async () => {
    const { store, other, email, keys, acquire } = setup();
    const pending = await acquire('reset_password');
    const active = await acquire('register');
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
    expect(await redis.mget(keys.email, keys.hour, keys.day)).toEqual(['2', '2', '2']);
  });

  it('重置密码预检与核销共用错误次数，达到上限后正确码也失效', async () => {
    const { store, other, email, acquire } = setup();
    const slot = await acquire('reset_password');
    expect(await store.confirmSendSlot(slot, 'sent', NOW)).toBe(true);
    for (let i = 1; i < VERIFICATION_MAX_ATTEMPTS; i += 1) {
      expect(await other.peekVerifyCode('reset_password', email, 'wrong')).toBe(false);
    }
    expect(await store.peekVerifyCode('reset_password', email, 'sent')).toBe(true);
    expect(await store.verifyAndConsumeCode('reset_password', email, 'wrong')).toBe(false);
    expect(await other.verifyAndConsumeCode('reset_password', email, 'sent')).toBe(false);
  });

  it('已存在但无 TTL 的配额键在下次受理时自动补设窗口过期时间', async () => {
    const { keys, acquire } = setup();
    await redis.set(keys.hour, '1');
    expect(await redis.ttl(keys.hour)).toBe(-1);
    await acquire('register');
    const ttl = await redis.ttl(keys.hour);
    expect(ttl).toBeGreaterThan(VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS - 10);
    expect(ttl).toBeLessThanOrEqual(VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS);
  });
});

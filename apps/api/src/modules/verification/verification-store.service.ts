import { timingSafeEqual } from 'node:crypto';

import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import { formatSiteDate } from '@moelian/contracts/common';

import {
  VERIFICATION_EMAIL_DAILY_LIMIT,
  VERIFICATION_EMAIL_DAILY_WINDOW_SECONDS,
  VERIFICATION_GLOBAL_DAILY_LIMIT,
  VERIFICATION_GLOBAL_DAILY_WINDOW_SECONDS,
  VERIFICATION_GLOBAL_HOURLY_LIMIT,
  VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS,
  VERIFICATION_MAX_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
} from './verification.constants.ts';
import type { VerificationPurpose } from './verification.constants.ts';

export type AcquireSendSlotResult =
  | { allowed: true }
  | { allowed: false; reason: 'cooldown' | 'quota' | 'daily_limit'; retryAfterSeconds: number };

interface MemoryCodeEntry {
  hash: string;
  attempts: number;
  expiresAtMs: number;
}

interface MemoryCounterEntry {
  count: number;
  expiresAtMs: number;
}

const ACQUIRE_QUOTA_LUA = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local windowSec = tonumber(ARGV[2])

local count = redis.call('INCR', key)
local ttl = redis.call('TTL', key)
if count == 1 or ttl < 0 then
  redis.call('EXPIRE', key, windowSec)
  ttl = windowSec
end
if count > limit then
  redis.call('DECR', key)
  return { 0, ttl }
end
return { 1, ttl }
`;

const RELEASE_QUOTA_LUA = `
local key = KEYS[1]
local current = tonumber(redis.call('GET', key))
if not current then
  return 0
end
if current <= 1 then
  redis.call('DEL', key)
  return 0
end
return redis.call('DECR', key)
`;

const PEEK_VERIFY_CODE_LUA = `
local key = KEYS[1]
local expectedHash = ARGV[1]
local maxAttempts = tonumber(ARGV[2])

local storedHash = redis.call('HGET', key, 'hash')
if not storedHash then
  return 0
end

local attempts = tonumber(redis.call('HGET', key, 'attempts')) or 0
if attempts >= maxAttempts then
  redis.call('DEL', key)
  return 0
end

if storedHash == expectedHash then
  return 1
end

local nextAttempts = redis.call('HINCRBY', key, 'attempts', 1)
if nextAttempts >= maxAttempts then
  redis.call('DEL', key)
end
return 0
`;

const CONSUME_VERIFY_CODE_LUA = `
local key = KEYS[1]
local expectedHash = ARGV[1]
local maxAttempts = tonumber(ARGV[2])

local storedHash = redis.call('HGET', key, 'hash')
if not storedHash then
  return 0
end

local attempts = tonumber(redis.call('HGET', key, 'attempts')) or 0
if attempts >= maxAttempts then
  redis.call('DEL', key)
  return 0
end

if storedHash == expectedHash then
  redis.call('DEL', key)
  return 1
end

local nextAttempts = redis.call('HINCRBY', key, 'attempts', 1)
if nextAttempts >= maxAttempts then
  redis.call('DEL', key)
end
return 0
`;

const timingSafeHexEqual = (left: string, right: string): boolean => {
  const leftBuf = Buffer.from(left, 'utf8');
  const rightBuf = Buffer.from(right, 'utf8');
  return leftBuf.length === rightBuf.length && timingSafeEqual(leftBuf, rightBuf);
};

@Injectable()
export class VerificationStoreService {
  private readonly keyPrefix: string;
  private readonly memoryCodes = new Map<string, MemoryCodeEntry>();
  private readonly memoryCooldownUntilMap = new Map<string, number>();
  private readonly memoryQuotas = new Map<string, MemoryCounterEntry>();

  constructor(
    config: AppConfigService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null = null,
  ) {
    this.keyPrefix = config.redis.keyPrefix;
  }

  async acquireSendSlot(
    purpose: VerificationPurpose,
    email: string,
    consumeMailQuota: boolean,
    nowMs: number = Date.now(),
  ): Promise<AcquireSendSlotResult> {
    if (this.redis) {
      return this.acquireSendSlotRedis(this.redis, purpose, email, consumeMailQuota, nowMs);
    }
    return this.acquireSendSlotMemory(purpose, email, consumeMailQuota, nowMs);
  }

  async releaseSendSlot(
    purpose: VerificationPurpose,
    email: string,
    releaseMailQuota: boolean,
    nowMs: number = Date.now(),
  ): Promise<void> {
    if (this.redis) {
      await this.redis.del(this.cooldownKey(purpose, email));
      if (releaseMailQuota) {
        await Promise.all([
          this.redis.eval(RELEASE_QUOTA_LUA, 1, this.emailDailyQuotaKey(email)),
          this.redis.eval(RELEASE_QUOTA_LUA, 1, this.globalHourlyQuotaKey()),
          this.redis.eval(RELEASE_QUOTA_LUA, 1, this.globalDailyQuotaKey(nowMs)),
        ]);
      }
      return;
    }

    this.memoryCooldownUntilMap.delete(this.cooldownKey(purpose, email));
    if (releaseMailQuota) {
      this.decrementMemoryQuota(this.emailDailyQuotaKey(email));
      this.decrementMemoryQuota(this.globalHourlyQuotaKey());
      this.decrementMemoryQuota(this.globalDailyQuotaKey(nowMs));
    }
  }

  async saveCode(
    purpose: VerificationPurpose,
    email: string,
    codeHash: string,
    ttlSeconds: number,
    nowMs: number = Date.now(),
  ): Promise<void> {
    const key = this.codeKey(purpose, email);
    if (this.redis) {
      await this.redis.hset(key, 'hash', codeHash, 'attempts', '0');
      await this.redis.expire(key, ttlSeconds);
      return;
    }
    this.memoryCodes.set(key, {
      hash: codeHash,
      attempts: 0,
      expiresAtMs: nowMs + ttlSeconds * 1000,
    });
  }

  async peekVerifyCode(
    purpose: VerificationPurpose,
    email: string,
    expectedHash: string,
    nowMs: number = Date.now(),
  ): Promise<boolean> {
    const key = this.codeKey(purpose, email);
    if (this.redis) {
      const outcome = await this.redis.eval(
        PEEK_VERIFY_CODE_LUA,
        1,
        key,
        expectedHash,
        VERIFICATION_MAX_ATTEMPTS,
      );
      return outcome === 1;
    }
    return this.verifyMemoryCode(key, expectedHash, false, nowMs);
  }

  async verifyAndConsumeCode(
    purpose: VerificationPurpose,
    email: string,
    expectedHash: string,
    nowMs: number = Date.now(),
  ): Promise<boolean> {
    const key = this.codeKey(purpose, email);
    if (this.redis) {
      const outcome = await this.redis.eval(
        CONSUME_VERIFY_CODE_LUA,
        1,
        key,
        expectedHash,
        VERIFICATION_MAX_ATTEMPTS,
      );
      return outcome === 1;
    }
    return this.verifyMemoryCode(key, expectedHash, true, nowMs);
  }

  async invalidateCode(purpose: VerificationPurpose, email: string): Promise<void> {
    const key = this.codeKey(purpose, email);
    if (this.redis) {
      await this.redis.del(key);
      return;
    }
    this.memoryCodes.delete(key);
  }

  private async acquireSendSlotRedis(
    redis: Redis,
    purpose: VerificationPurpose,
    email: string,
    consumeMailQuota: boolean,
    nowMs: number,
  ): Promise<AcquireSendSlotResult> {
    const cooldownKey = this.cooldownKey(purpose, email);
    const acquired = await redis.set(
      cooldownKey,
      '1',
      'EX',
      VERIFICATION_RESEND_COOLDOWN_SECONDS,
      'NX',
    );
    if (acquired !== 'OK') {
      const ttl = await redis.ttl(cooldownKey);
      return {
        allowed: false,
        reason: 'cooldown',
        retryAfterSeconds: Math.max(1, ttl > 0 ? ttl : VERIFICATION_RESEND_COOLDOWN_SECONDS),
      };
    }

    const globalDailyKey = this.globalDailyQuotaKey(nowMs);
    if (!consumeMailQuota) {
      // 未注册邮箱找回密码不消耗配额，但全站日限额满载时须同步拒绝，避免 429 vs 200 泄露账号存在性。
      const rawCount = await redis.get(globalDailyKey);
      if (Number(rawCount ?? 0) >= VERIFICATION_GLOBAL_DAILY_LIMIT) {
        await redis.del(cooldownKey);
        return {
          allowed: false,
          reason: 'daily_limit',
          retryAfterSeconds: VERIFICATION_GLOBAL_DAILY_WINDOW_SECONDS,
        };
      }
      return { allowed: true };
    }

    const globalDaily = await this.acquireRedisQuota(
      redis,
      globalDailyKey,
      VERIFICATION_GLOBAL_DAILY_LIMIT,
      VERIFICATION_GLOBAL_DAILY_WINDOW_SECONDS,
    );
    if (!globalDaily.allowed) {
      await redis.del(cooldownKey);
      return {
        allowed: false,
        reason: 'daily_limit',
        retryAfterSeconds: globalDaily.retryAfterSeconds,
      };
    }

    const emailQuota = await this.acquireRedisQuota(
      redis,
      this.emailDailyQuotaKey(email),
      VERIFICATION_EMAIL_DAILY_LIMIT,
      VERIFICATION_EMAIL_DAILY_WINDOW_SECONDS,
    );
    if (!emailQuota.allowed) {
      await Promise.all([redis.del(cooldownKey), redis.eval(RELEASE_QUOTA_LUA, 1, globalDailyKey)]);
      return { allowed: false, reason: 'quota', retryAfterSeconds: emailQuota.retryAfterSeconds };
    }

    const globalHourly = await this.acquireRedisQuota(
      redis,
      this.globalHourlyQuotaKey(),
      VERIFICATION_GLOBAL_HOURLY_LIMIT,
      VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS,
    );
    if (!globalHourly.allowed) {
      await Promise.all([
        redis.del(cooldownKey),
        redis.eval(RELEASE_QUOTA_LUA, 1, globalDailyKey),
        redis.eval(RELEASE_QUOTA_LUA, 1, this.emailDailyQuotaKey(email)),
      ]);
      return {
        allowed: false,
        reason: 'quota',
        retryAfterSeconds: globalHourly.retryAfterSeconds,
      };
    }

    return { allowed: true };
  }

  private async acquireRedisQuota(
    redis: Redis,
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const raw = await redis.eval(ACQUIRE_QUOTA_LUA, 1, key, limit, windowSeconds);
    if (!Array.isArray(raw) || raw.length < 2) {
      return { allowed: true, retryAfterSeconds: 0 };
    }
    const allowed = Number(raw[0]) === 1;
    const ttl = Math.max(1, Number(raw[1]) || windowSeconds);
    return { allowed, retryAfterSeconds: ttl };
  }

  private acquireSendSlotMemory(
    purpose: VerificationPurpose,
    email: string,
    consumeMailQuota: boolean,
    nowMs: number,
  ): AcquireSendSlotResult {
    const cooldownKey = this.cooldownKey(purpose, email);
    const cooldownUntil = this.memoryCooldownUntilMap.get(cooldownKey);
    if (cooldownUntil !== undefined && cooldownUntil > nowMs) {
      return {
        allowed: false,
        reason: 'cooldown',
        retryAfterSeconds: Math.max(1, Math.ceil((cooldownUntil - nowMs) / 1000)),
      };
    }

    const globalDailyKey = this.globalDailyQuotaKey(nowMs);
    const globalDailyCheck = this.checkMemoryQuota(
      globalDailyKey,
      VERIFICATION_GLOBAL_DAILY_LIMIT,
      nowMs,
    );
    if (!globalDailyCheck.allowed) {
      return {
        allowed: false,
        reason: 'daily_limit',
        retryAfterSeconds: globalDailyCheck.retryAfterSeconds,
      };
    }

    if (consumeMailQuota) {
      const emailCheck = this.checkMemoryQuota(
        this.emailDailyQuotaKey(email),
        VERIFICATION_EMAIL_DAILY_LIMIT,
        nowMs,
      );
      if (!emailCheck.allowed) {
        return { allowed: false, reason: 'quota', retryAfterSeconds: emailCheck.retryAfterSeconds };
      }
      const globalHourlyCheck = this.checkMemoryQuota(
        this.globalHourlyQuotaKey(),
        VERIFICATION_GLOBAL_HOURLY_LIMIT,
        nowMs,
      );
      if (!globalHourlyCheck.allowed) {
        return {
          allowed: false,
          reason: 'quota',
          retryAfterSeconds: globalHourlyCheck.retryAfterSeconds,
        };
      }

      this.incrementMemoryQuota(
        this.emailDailyQuotaKey(email),
        VERIFICATION_EMAIL_DAILY_WINDOW_SECONDS,
        nowMs,
      );
      this.incrementMemoryQuota(
        this.globalHourlyQuotaKey(),
        VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS,
        nowMs,
      );
      this.incrementMemoryQuota(globalDailyKey, VERIFICATION_GLOBAL_DAILY_WINDOW_SECONDS, nowMs);
    }

    this.memoryCooldownUntilMap.set(
      cooldownKey,
      nowMs + VERIFICATION_RESEND_COOLDOWN_SECONDS * 1000,
    );
    return { allowed: true };
  }

  private checkMemoryQuota(
    key: string,
    limit: number,
    nowMs: number,
  ): { allowed: boolean; retryAfterSeconds: number } {
    const existing = this.memoryQuotas.get(key);
    if (!existing || existing.expiresAtMs <= nowMs) {
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (existing.count >= limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.expiresAtMs - nowMs) / 1000)),
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  private incrementMemoryQuota(key: string, windowSeconds: number, nowMs: number): void {
    const existing = this.memoryQuotas.get(key);
    if (!existing || existing.expiresAtMs <= nowMs) {
      this.memoryQuotas.set(key, {
        count: 1,
        expiresAtMs: nowMs + windowSeconds * 1000,
      });
      return;
    }
    existing.count += 1;
  }

  private decrementMemoryQuota(key: string): void {
    const existing = this.memoryQuotas.get(key);
    if (!existing) {
      return;
    }
    if (existing.count <= 1) {
      this.memoryQuotas.delete(key);
      return;
    }
    existing.count -= 1;
  }

  private verifyMemoryCode(
    key: string,
    expectedHash: string,
    consume: boolean,
    nowMs: number,
  ): boolean {
    const entry = this.memoryCodes.get(key);
    if (!entry || entry.expiresAtMs <= nowMs) {
      this.memoryCodes.delete(key);
      return false;
    }
    if (entry.attempts >= VERIFICATION_MAX_ATTEMPTS) {
      this.memoryCodes.delete(key);
      return false;
    }
    if (timingSafeHexEqual(entry.hash, expectedHash)) {
      if (consume) {
        this.memoryCodes.delete(key);
      }
      return true;
    }
    entry.attempts += 1;
    if (entry.attempts >= VERIFICATION_MAX_ATTEMPTS) {
      this.memoryCodes.delete(key);
    }
    return false;
  }

  private codeKey(purpose: VerificationPurpose, email: string): string {
    return `${this.keyPrefix}:user:v:{${purpose}:${email}}:code`;
  }

  private cooldownKey(purpose: VerificationPurpose, email: string): string {
    return `${this.keyPrefix}:user:v:{${purpose}:${email}}:cooldown`;
  }

  private emailDailyQuotaKey(email: string): string {
    return `${this.keyPrefix}:user:v:quota:email:${email}`;
  }

  private globalHourlyQuotaKey(): string {
    return `${this.keyPrefix}:user:v:quota:global:1h`;
  }

  private globalDailyQuotaKey(nowMs: number): string {
    return `${this.keyPrefix}:user:v:quota:global:${formatSiteDate(new Date(nowMs))}`;
  }
}

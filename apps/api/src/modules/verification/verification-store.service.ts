import { randomUUID, timingSafeEqual } from 'node:crypto';

import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import { formatSiteDate } from '@moelian/contracts/common';

import {
  VERIFICATION_CODE_TTL_SECONDS,
  VERIFICATION_EMAIL_DAILY_LIMIT,
  VERIFICATION_EMAIL_DAILY_WINDOW_SECONDS,
  VERIFICATION_GLOBAL_DAILY_LIMIT,
  VERIFICATION_GLOBAL_DAILY_WINDOW_SECONDS,
  VERIFICATION_GLOBAL_HOURLY_LIMIT,
  VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS,
  VERIFICATION_MAX_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
  VERIFICATION_RESERVATION_MS,
} from './verification.constants.ts';
import type { VerificationPurpose } from './verification.constants.ts';

export interface SendSlot {
  id: string;
  purpose: VerificationPurpose;
  email: string;
  startedAtMs: number;
}

type AcquireSendSlotResult =
  | { allowed: true; slot: SendSlot }
  | { allowed: false; reason: 'cooldown' | 'quota' | 'daily_limit'; retryAfterSeconds: number };

interface MemoryCodeEntry {
  hash: string;
  attempts: number;
  expiresAtMs: number;
}

interface MemoryQuota {
  count: number;
  expiresAtMs: number;
  pending: Map<string, number>;
}

const QUOTAS = [
  {
    index: 0,
    limit: VERIFICATION_GLOBAL_DAILY_LIMIT,
    seconds: VERIFICATION_GLOBAL_DAILY_WINDOW_SECONDS,
  },
  {
    index: 1,
    limit: VERIFICATION_EMAIL_DAILY_LIMIT,
    seconds: VERIFICATION_EMAIL_DAILY_WINDOW_SECONDS,
  },
  {
    index: 2,
    limit: VERIFICATION_GLOBAL_HOURLY_LIMIT,
    seconds: VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS,
  },
] as const;
const LIMITS = QUOTAS.map(({ limit }) => limit);
const WINDOWS = QUOTAS.map(({ seconds }) => seconds);

// KEYS 依次为冷却、验证码、三组正式计数及对应的临时预占。静默找回走相同检查，但只写冷却。
const ACQUIRE_LUA = `
local id, now, lease, cooldown, deliver = ARGV[1], tonumber(ARGV[2]), tonumber(ARGV[3]), ARGV[4], ARGV[5]
local ttl = redis.call('PTTL', KEYS[1])
if ttl >= 0 then return {'cooldown', math.max(1, math.ceil(ttl / 1000))} end
for i = 1, 3 do
  local counter, pending = KEYS[i + 2], KEYS[i + 5]
  redis.call('ZREMRANGEBYSCORE', pending, '-inf', now)
  local count = tonumber(redis.call('GET', counter) or '0')
  if count + redis.call('ZCARD', pending) >= tonumber(ARGV[i + 5]) then
    local retry = redis.call('TTL', counter)
    local first = redis.call('ZRANGE', pending, 0, 0, 'WITHSCORES')
    if first[2] then
      local wait = math.ceil((tonumber(first[2]) - now) / 1000)
      if retry < 0 or wait < retry then retry = wait end
    end
    return {i == 1 and 'daily_limit' or 'quota', math.max(1, retry)}
  end
end
redis.call('SET', KEYS[1], id, 'EX', cooldown)
if deliver == '1' then
  for i = 6, 8 do
    redis.call('ZADD', KEYS[i], now + lease, id)
    redis.call('PEXPIRE', KEYS[i], lease)
  end
end
return {'allowed', 0}
`;

// 确认、消费或撤销后保留剩余冷却时间，抹掉所有权，迟到的任务不能再写码或解除冷却。
const RETIRE_SLOT_LUA = `redis.call('SET', KEYS[1], '1', 'XX', 'KEEPTTL')`;
const RELEASE_LUA = `
for i = 6, 8 do redis.call('ZREM', KEYS[i], ARGV[1]) end
if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[1]) end
return 1
`;
const CONFIRM_LUA = `
local id, now = ARGV[1], tonumber(ARGV[2])
local valid = redis.call('GET', KEYS[1]) == id
for i = 6, 8 do
  local deadline = redis.call('ZSCORE', KEYS[i], id)
  if not deadline or tonumber(deadline) <= now then valid = false end
  redis.call('ZREM', KEYS[i], id)
end
if not valid then return 0 end
for i = 3, 5 do
  if redis.call('INCR', KEYS[i]) == 1 then redis.call('EXPIRE', KEYS[i], ARGV[i + 2]) end
end
${RETIRE_SLOT_LUA}
redis.call('HSET', KEYS[2], 'hash', ARGV[3], 'attempts', '0')
redis.call('EXPIRE', KEYS[2], ARGV[4])
return 1
`;

const INVALIDATE_LUA = `
${RETIRE_SLOT_LUA}
return redis.call('DEL', KEYS[2])
`;

const VERIFY_LUA = `
local key = KEYS[2]
local storedHash = redis.call('HGET', key, 'hash')
if not storedHash then return 0 end
if storedHash == ARGV[1] then
  if ARGV[3] == '1' then
    redis.call('DEL', key)
    ${RETIRE_SLOT_LUA}
  end
  return 1
end
if redis.call('HINCRBY', key, 'attempts', 1) >= tonumber(ARGV[2]) then
  redis.call('DEL', key)
end
return 0
`;

@Injectable()
export class VerificationStoreService {
  private readonly keyPrefix: string;
  private readonly memoryCodes = new Map<string, MemoryCodeEntry>();
  private readonly memoryCooldownByKey = new Map<string, { id: string; expiresAtMs: number }>();
  private readonly memoryQuotas = new Map<string, MemoryQuota>();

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
    const slot = { id: randomUUID(), purpose, email, startedAtMs: nowMs };
    if (this.redis) {
      const keys = this.slotKeys(slot);
      const result = await this.redis.eval(
        ACQUIRE_LUA,
        keys.length,
        ...keys,
        slot.id,
        nowMs,
        VERIFICATION_RESERVATION_MS,
        VERIFICATION_RESEND_COOLDOWN_SECONDS,
        Number(consumeMailQuota),
        ...LIMITS,
      );
      if (!Array.isArray(result)) throw new Error('验证码配额响应异常');
      const reason: unknown = result[0];
      const retryAfterSeconds: unknown = result[1];
      if (reason === 'allowed') return { allowed: true, slot };
      if (
        (reason === 'cooldown' || reason === 'quota' || reason === 'daily_limit') &&
        typeof retryAfterSeconds === 'number'
      ) {
        return { allowed: false, reason, retryAfterSeconds };
      }
      throw new Error('验证码配额响应异常');
    }

    const [cooldownKey] = this.codeKeys(purpose, email);
    const cooldown = this.memoryCooldownByKey.get(cooldownKey);
    if (cooldown && cooldown.expiresAtMs > nowMs) {
      return {
        allowed: false,
        reason: 'cooldown',
        retryAfterSeconds: Math.ceil((cooldown.expiresAtMs - nowMs) / 1000),
      };
    }
    const quotas = this.quotaKeys(slot);
    for (const { index: i, limit } of QUOTAS) {
      const quota = this.memoryQuotas.get(quotas[i]);
      if (!quota) continue;
      if (quota.expiresAtMs <= nowMs) quota.count = 0;
      let retryAt = quota.count ? quota.expiresAtMs : Infinity;
      for (const [id, deadline] of quota.pending) {
        if (deadline <= nowMs) quota.pending.delete(id);
        else retryAt = Math.min(retryAt, deadline);
      }
      if (quota.count + quota.pending.size >= limit) {
        return {
          allowed: false,
          reason: i === 0 ? 'daily_limit' : 'quota',
          retryAfterSeconds: Math.ceil((retryAt - nowMs) / 1000),
        };
      }
    }
    this.memoryCooldownByKey.set(cooldownKey, {
      id: slot.id,
      expiresAtMs: nowMs + VERIFICATION_RESEND_COOLDOWN_SECONDS * 1000,
    });
    if (consumeMailQuota) {
      for (const key of quotas) {
        let quota = this.memoryQuotas.get(key);
        if (!quota) {
          quota = { count: 0, expiresAtMs: 0, pending: new Map() };
          this.memoryQuotas.set(key, quota);
        }
        quota.pending.set(slot.id, nowMs + VERIFICATION_RESERVATION_MS);
      }
    }
    return { allowed: true, slot };
  }

  async releaseSendSlot(slot: SendSlot): Promise<void> {
    if (this.redis) {
      const keys = this.slotKeys(slot);
      await this.redis.eval(RELEASE_LUA, keys.length, ...keys, slot.id);
      return;
    }
    const [key] = this.codeKeys(slot.purpose, slot.email);
    if (this.memoryCooldownByKey.get(key)?.id === slot.id) this.memoryCooldownByKey.delete(key);
    for (const counter of this.quotaKeys(slot))
      this.memoryQuotas.get(counter)?.pending.delete(slot.id);
  }

  async confirmSendSlot(slot: SendSlot, codeHash: string, nowMs = Date.now()): Promise<boolean> {
    if (this.redis) {
      const keys = this.slotKeys(slot);
      const result = await this.redis.eval(
        CONFIRM_LUA,
        keys.length,
        ...keys,
        slot.id,
        nowMs,
        codeHash,
        VERIFICATION_CODE_TTL_SECONDS,
        ...WINDOWS,
      );
      return result === 1;
    }
    const [cooldownKey, codeKey] = this.codeKeys(slot.purpose, slot.email);
    const cooldown = this.memoryCooldownByKey.get(cooldownKey);
    const quotas = this.quotaKeys(slot).map((key) => this.memoryQuotas.get(key));
    let valid = cooldown?.id === slot.id;
    for (const quota of quotas) {
      if ((quota?.pending.get(slot.id) ?? 0) <= nowMs) valid = false;
      quota?.pending.delete(slot.id);
    }
    if (!valid || !cooldown) return false;
    cooldown.id = '1';
    for (const { index: i, seconds } of QUOTAS) {
      const quota = quotas[i];
      if (!quota) continue;
      if (quota.expiresAtMs <= nowMs) {
        quota.count = 0;
        quota.expiresAtMs = nowMs + seconds * 1000;
      }
      quota.count += 1;
    }
    this.memoryCodes.set(codeKey, {
      hash: codeHash,
      attempts: 0,
      expiresAtMs: nowMs + VERIFICATION_CODE_TTL_SECONDS * 1000,
    });
    return true;
  }

  peekVerifyCode(
    purpose: VerificationPurpose,
    email: string,
    expectedHash: string,
    nowMs = Date.now(),
  ): Promise<boolean> {
    return this.verifyCode(purpose, email, expectedHash, false, nowMs);
  }

  verifyAndConsumeCode(
    purpose: VerificationPurpose,
    email: string,
    expectedHash: string,
    nowMs = Date.now(),
  ): Promise<boolean> {
    return this.verifyCode(purpose, email, expectedHash, true, nowMs);
  }

  async invalidateCode(purpose: VerificationPurpose, email: string): Promise<void> {
    const keys = this.codeKeys(purpose, email);
    if (this.redis) {
      await this.redis.eval(INVALIDATE_LUA, keys.length, ...keys);
      return;
    }
    this.invalidateMemoryCode(...keys);
  }

  private invalidateMemoryCode(cooldownKey: string, codeKey: string): void {
    const cooldown = this.memoryCooldownByKey.get(cooldownKey);
    if (cooldown) cooldown.id = '1';
    this.memoryCodes.delete(codeKey);
  }

  private async verifyCode(
    purpose: VerificationPurpose,
    email: string,
    expectedHash: string,
    consume: boolean,
    nowMs: number,
  ): Promise<boolean> {
    const keys = this.codeKeys(purpose, email);
    if (this.redis) {
      const result = await this.redis.eval(
        VERIFY_LUA,
        keys.length,
        ...keys,
        expectedHash,
        VERIFICATION_MAX_ATTEMPTS,
        Number(consume),
      );
      return result === 1;
    }
    const entry = this.memoryCodes.get(keys[1]);
    if (!entry || entry.expiresAtMs <= nowMs) {
      this.memoryCodes.delete(keys[1]);
      return false;
    }
    const stored = Buffer.from(entry.hash);
    const expected = Buffer.from(expectedHash);
    if (stored.length === expected.length && timingSafeEqual(stored, expected)) {
      if (consume) this.invalidateMemoryCode(...keys);
      return true;
    }
    entry.attempts += 1;
    if (entry.attempts >= VERIFICATION_MAX_ATTEMPTS) this.memoryCodes.delete(keys[1]);
    return false;
  }

  private codeKeys(purpose: VerificationPurpose, email: string): [string, string] {
    const prefix = `${this.keyPrefix}:user:v:{${purpose}:${email}}`;
    return [`${prefix}:cooldown`, `${prefix}:code`];
  }

  private quotaKeys(slot: SendSlot): [string, string, string] {
    const prefix = `${this.keyPrefix}:user:v:quota`;
    return [
      `${prefix}:global:${formatSiteDate(new Date(slot.startedAtMs))}`,
      `${prefix}:email:${slot.email}`,
      `${prefix}:global:1h`,
    ];
  }

  private slotKeys(slot: SendSlot): Array<string> {
    const quotas = this.quotaKeys(slot);
    return [
      ...this.codeKeys(slot.purpose, slot.email),
      ...quotas,
      ...quotas.map((key) => `${key}:pending`),
    ];
  }
}

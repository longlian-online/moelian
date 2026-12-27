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
} from './verification.constants.ts';
import type { VerificationPurpose } from './verification.constants.ts';

export interface SendSlot {
  id: string;
  purpose: VerificationPurpose;
  email: string;
  consumeMailQuota: boolean;
  startedAtMs: number;
}

type QuotaRejectReason = 'cooldown' | 'quota' | 'daily_limit';

type AcquireSendSlotResult =
  | { allowed: true; slot: SendSlot }
  | { allowed: false; reason: QuotaRejectReason; retryAfterSeconds: number };

interface MemoryCodeEntry {
  hash: string;
  attempts: number;
  expiresAtMs: number;
}

interface MemoryCooldownEntry {
  owner: string;
  expiresAtMs: number;
}

interface MemoryQuotaEntry {
  count: number;
  expiresAtMs: number;
}

interface QuotaSpec {
  readonly reason: 'daily_limit' | 'quota';
  readonly limit: number;
  readonly windowSeconds: number;
  readonly key: (scope: string, slot: Pick<SendSlot, 'email' | 'startedAtMs'>) => string;
}

const RETIRED_SLOT_OWNER = '1';

const QUOTA_SPECS = [
  {
    reason: 'daily_limit',
    limit: VERIFICATION_GLOBAL_DAILY_LIMIT,
    windowSeconds: VERIFICATION_GLOBAL_DAILY_WINDOW_SECONDS,
    key: (scope, slot) => `${scope}:quota:global:${formatSiteDate(new Date(slot.startedAtMs))}`,
  },
  {
    reason: 'quota',
    limit: VERIFICATION_EMAIL_DAILY_LIMIT,
    windowSeconds: VERIFICATION_EMAIL_DAILY_WINDOW_SECONDS,
    key: (scope, slot) => `${scope}:quota:email:${slot.email}`,
  },
  {
    reason: 'quota',
    limit: VERIFICATION_GLOBAL_HOURLY_LIMIT,
    windowSeconds: VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS,
    key: (scope) => `${scope}:quota:global:1h`,
  },
] as const satisfies ReadonlyArray<QuotaSpec>;

const QUOTA_ACQUIRE_ARGS = QUOTA_SPECS.flatMap(({ limit, windowSeconds, reason }) => [
  limit,
  windowSeconds,
  reason,
]);

// 确认、消费或作废后保留剩余冷却时间，抹掉槽位所有权以阻止在途旧任务激活或回滚。
const RETIRE_SLOT_LUA = `redis.call('SET', KEYS[1], '${RETIRED_SLOT_OWNER}', 'XX', 'KEEPTTL')`;

// KEYS[1] 为冷却键，KEYS[2..N] 与 QUOTA_SPECS 一一对应；静默找回只写冷却不增配额。
const ACQUIRE_LUA = `
local id, cooldown, deliver = ARGV[1], tonumber(ARGV[2]), ARGV[3]
local cooldownTtl = redis.call('PTTL', KEYS[1])
if cooldownTtl >= 0 then
  return {'cooldown', math.max(1, math.ceil(cooldownTtl / 1000))}
end
for i = 2, #KEYS do
  local offset = 4 + (i - 2) * 3
  local limit = tonumber(ARGV[offset])
  local windowSec = tonumber(ARGV[offset + 1])
  local reason = ARGV[offset + 2]
  local count = tonumber(redis.call('GET', KEYS[i]) or '0')
  if count >= limit then
    local ttl = redis.call('TTL', KEYS[i])
    return {reason, math.max(1, ttl > 0 and ttl or windowSec)}
  end
end
redis.call('SET', KEYS[1], id, 'EX', cooldown)
if deliver == '1' then
  for i = 2, #KEYS do
    local windowSec = tonumber(ARGV[5 + (i - 2) * 3])
    local nextCount = redis.call('INCR', KEYS[i])
    if nextCount == 1 or redis.call('TTL', KEYS[i]) < 0 then
      redis.call('EXPIRE', KEYS[i], windowSec)
    end
  end
end
return {'allowed', 0}
`;

const CONFIRM_LUA = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
${RETIRE_SLOT_LUA}
redis.call('HSET', KEYS[2], 'hash', ARGV[2], 'attempts', '0')
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[3]))
return 1
`;

const RELEASE_LUA = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('DEL', KEYS[1])
if ARGV[2] == '1' then
  for i = 2, #KEYS do
    local current = tonumber(redis.call('GET', KEYS[i]))
    if current then
      if current <= 1 then
        redis.call('DEL', KEYS[i])
      else
        redis.call('DECR', KEYS[i])
      end
    end
  end
end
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

const isQuotaRejectReason = (value: unknown): value is QuotaRejectReason =>
  value === 'cooldown' || value === 'quota' || value === 'daily_limit';

const parseAcquireResult = (raw: unknown, slot: SendSlot): AcquireSendSlotResult => {
  if (Array.isArray(raw)) {
    const reason: unknown = raw[0];
    const retryAfterSeconds: unknown = raw[1];
    if (reason === 'allowed') {
      return { allowed: true, slot };
    }
    if (isQuotaRejectReason(reason) && typeof retryAfterSeconds === 'number') {
      return { allowed: false, reason, retryAfterSeconds };
    }
  }
  throw new Error('验证码配额响应异常');
};

@Injectable()
export class VerificationStoreService {
  // Hash Tag `{user:v}` 确保单机与 Redis Cluster 下冷却、验证码与配额键同槽，避免 CROSSSLOT。
  private readonly keyScope: string;
  private readonly memoryCodes = new Map<string, MemoryCodeEntry>();
  private readonly memoryCooldownByKey = new Map<string, MemoryCooldownEntry>();
  private readonly memoryQuotas = new Map<string, MemoryQuotaEntry>();

  constructor(
    config: AppConfigService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null = null,
  ) {
    this.keyScope = `${config.redis.keyPrefix}:{user:v}`;
  }

  acquireSendSlot(
    purpose: VerificationPurpose,
    email: string,
    consumeMailQuota: boolean,
    nowMs: number = Date.now(),
  ): Promise<AcquireSendSlotResult> {
    const slot: SendSlot = {
      id: randomUUID(),
      purpose,
      email,
      consumeMailQuota,
      startedAtMs: nowMs,
    };
    if (this.redis) {
      return this.acquireSendSlotRedis(this.redis, slot);
    }
    return Promise.resolve(this.acquireSendSlotMemory(slot));
  }

  async confirmSendSlot(slot: SendSlot, codeHash: string, nowMs = Date.now()): Promise<boolean> {
    if (this.redis) {
      const keys = this.codeKeys(slot.purpose, slot.email);
      const result = await this.redis.eval(
        CONFIRM_LUA,
        keys.length,
        ...keys,
        slot.id,
        codeHash,
        VERIFICATION_CODE_TTL_SECONDS,
      );
      return result === 1;
    }
    return this.confirmSendSlotMemory(slot, codeHash, nowMs);
  }

  async releaseSendSlot(slot: SendSlot, nowMs = Date.now()): Promise<void> {
    if (this.redis) {
      const keys = this.quotaSlotKeys(slot);
      await this.redis.eval(
        RELEASE_LUA,
        keys.length,
        ...keys,
        slot.id,
        Number(slot.consumeMailQuota),
      );
      return;
    }
    this.releaseSendSlotMemory(slot, nowMs);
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

  private async acquireSendSlotRedis(redis: Redis, slot: SendSlot): Promise<AcquireSendSlotResult> {
    const keys = this.quotaSlotKeys(slot);
    const raw = await redis.eval(
      ACQUIRE_LUA,
      keys.length,
      ...keys,
      slot.id,
      VERIFICATION_RESEND_COOLDOWN_SECONDS,
      Number(slot.consumeMailQuota),
      ...QUOTA_ACQUIRE_ARGS,
    );
    return parseAcquireResult(raw, slot);
  }

  private acquireSendSlotMemory(slot: SendSlot): AcquireSendSlotResult {
    const [cooldownKey] = this.codeKeys(slot.purpose, slot.email);
    const nowMs = slot.startedAtMs;
    const cooldown = this.memoryCooldownByKey.get(cooldownKey);
    if (cooldown && cooldown.expiresAtMs > nowMs) {
      return {
        allowed: false,
        reason: 'cooldown',
        retryAfterSeconds: Math.max(1, Math.ceil((cooldown.expiresAtMs - nowMs) / 1000)),
      };
    }

    for (const spec of QUOTA_SPECS) {
      const key = spec.key(this.keyScope, slot);
      const entry = this.memoryQuotas.get(key);
      if (entry && entry.expiresAtMs > nowMs && entry.count >= spec.limit) {
        return {
          allowed: false,
          reason: spec.reason,
          retryAfterSeconds: Math.max(1, Math.ceil((entry.expiresAtMs - nowMs) / 1000)),
        };
      }
    }

    this.memoryCooldownByKey.set(cooldownKey, {
      owner: slot.id,
      expiresAtMs: nowMs + VERIFICATION_RESEND_COOLDOWN_SECONDS * 1000,
    });
    if (slot.consumeMailQuota) {
      for (const spec of QUOTA_SPECS) {
        const key = spec.key(this.keyScope, slot);
        const existing = this.memoryQuotas.get(key);
        if (!existing || existing.expiresAtMs <= nowMs) {
          this.memoryQuotas.set(key, {
            count: 1,
            expiresAtMs: nowMs + spec.windowSeconds * 1000,
          });
        } else {
          existing.count += 1;
        }
      }
    }
    return { allowed: true, slot };
  }

  private confirmSendSlotMemory(slot: SendSlot, codeHash: string, nowMs: number): boolean {
    const [cooldownKey, codeKey] = this.codeKeys(slot.purpose, slot.email);
    const cooldown = this.memoryCooldownByKey.get(cooldownKey);
    if (!cooldown || cooldown.expiresAtMs <= nowMs || cooldown.owner !== slot.id) {
      return false;
    }
    cooldown.owner = RETIRED_SLOT_OWNER;
    this.memoryCodes.set(codeKey, {
      hash: codeHash,
      attempts: 0,
      expiresAtMs: nowMs + VERIFICATION_CODE_TTL_SECONDS * 1000,
    });
    return true;
  }

  private releaseSendSlotMemory(slot: SendSlot, nowMs: number): void {
    const [cooldownKey] = this.codeKeys(slot.purpose, slot.email);
    const cooldown = this.memoryCooldownByKey.get(cooldownKey);
    if (!cooldown || cooldown.expiresAtMs <= nowMs || cooldown.owner !== slot.id) {
      return;
    }
    this.memoryCooldownByKey.delete(cooldownKey);
    if (!slot.consumeMailQuota) {
      return;
    }
    for (const spec of QUOTA_SPECS) {
      const key = spec.key(this.keyScope, slot);
      const entry = this.memoryQuotas.get(key);
      if (!entry || entry.expiresAtMs <= nowMs || entry.count <= 1) {
        this.memoryQuotas.delete(key);
      } else {
        entry.count -= 1;
      }
    }
  }

  private invalidateMemoryCode(cooldownKey: string, codeKey: string): void {
    const cooldown = this.memoryCooldownByKey.get(cooldownKey);
    if (cooldown) {
      cooldown.owner = RETIRED_SLOT_OWNER;
    }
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

    const [cooldownKey, codeKey] = keys;
    const entry = this.memoryCodes.get(codeKey);
    if (!entry || entry.expiresAtMs <= nowMs) {
      this.memoryCodes.delete(codeKey);
      return false;
    }
    const stored = Buffer.from(entry.hash);
    const expected = Buffer.from(expectedHash);
    if (stored.length === expected.length && timingSafeEqual(stored, expected)) {
      if (consume) {
        this.invalidateMemoryCode(cooldownKey, codeKey);
      }
      return true;
    }
    entry.attempts += 1;
    if (entry.attempts >= VERIFICATION_MAX_ATTEMPTS) {
      this.memoryCodes.delete(codeKey);
    }
    return false;
  }

  private codeKeys(purpose: VerificationPurpose, email: string): [string, string] {
    const prefix = `${this.keyScope}:${purpose}:${email}`;
    return [`${prefix}:cooldown`, `${prefix}:code`];
  }

  private quotaSlotKeys(slot: SendSlot): Array<string> {
    const [cooldownKey] = this.codeKeys(slot.purpose, slot.email);
    return [cooldownKey, ...QUOTA_SPECS.map((spec) => spec.key(this.keyScope, slot))];
  }
}

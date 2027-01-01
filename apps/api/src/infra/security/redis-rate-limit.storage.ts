import { Inject, Injectable, OnApplicationShutdown, Optional } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';

export interface RateLimitStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}

export interface RedisRateLimitEvalClient {
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
}

interface MemoryBucketEntry {
  totalHits: number;
  expiresAtMs: number;
  blockExpiresAtMs: number;
}

const MEMORY_CLEANUP_INTERVAL_MS = 60_000;
const MEMORY_MAX_ENTRIES = 10_000;

const INCREMENT_LUA = `
local hitsKey = KEYS[1]
local blockKey = KEYS[2]
local ttlMs = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockMs = tonumber(ARGV[3])

local blockTtlMs = redis.call('PTTL', blockKey)
if blockTtlMs > 0 then
  local hits = tonumber(redis.call('GET', hitsKey)) or (limit + 1)
  local hitsTtlMs = redis.call('PTTL', hitsKey)
  if hitsTtlMs < 0 then
    hitsTtlMs = blockTtlMs
  end
  return { hits, hitsTtlMs, 1, blockTtlMs }
end

local hits = redis.call('INCR', hitsKey)
local hitsTtlMs = redis.call('PTTL', hitsKey)
if hits == 1 or hitsTtlMs < 0 then
  redis.call('PEXPIRE', hitsKey, ttlMs)
  hitsTtlMs = ttlMs
end

if hits > limit then
  if blockMs > 0 then
    redis.call('SET', blockKey, '1', 'PX', blockMs)
    redis.call('DEL', hitsKey)
    return { hits, hitsTtlMs, 1, blockMs }
  end
  return { hits, hitsTtlMs, 1, hitsTtlMs }
end

return { hits, hitsTtlMs, 0, 0 }
`;

const toPositiveSeconds = (ms: number): number => Math.max(1, Math.ceil(ms / 1000));

const parseLuaRecord = (raw: unknown): RateLimitStorageRecord | null => {
  if (!Array.isArray(raw) || raw.length < 4) {
    return null;
  }
  const totalHits = Number(raw[0]);
  const hitsTtlMs = Number(raw[1]);
  const blockedFlag = Number(raw[2]);
  const blockTtlMs = Number(raw[3]);
  if (
    !Number.isFinite(totalHits) ||
    !Number.isFinite(hitsTtlMs) ||
    !Number.isFinite(blockedFlag) ||
    !Number.isFinite(blockTtlMs)
  ) {
    return null;
  }
  const isBlocked = blockedFlag === 1;
  return {
    totalHits,
    timeToExpire: toPositiveSeconds(hitsTtlMs),
    isBlocked,
    timeToBlockExpire: isBlocked ? toPositiveSeconds(blockTtlMs) : 0,
  };
};

class MemoryRateLimitFallback {
  private readonly buckets = new Map<string, MemoryBucketEntry>();
  private readonly sweepTimer: ReturnType<typeof setInterval>;

  constructor() {
    this.sweepTimer = setInterval(() => {
      this.sweepExpired(Date.now());
    }, MEMORY_CLEANUP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  increment(
    key: string,
    ttlMs: number,
    limit: number,
    blockMs: number,
    ruleKey: string,
    nowMs: number = Date.now(),
  ): RateLimitStorageRecord {
    const storageKey = `${ruleKey}:${key}`;
    const existing = this.buckets.get(storageKey);

    if (existing && existing.blockExpiresAtMs > nowMs) {
      const remainingBlockMs = existing.blockExpiresAtMs - nowMs;
      const remainingHitsMs =
        existing.expiresAtMs > nowMs ? existing.expiresAtMs - nowMs : remainingBlockMs;
      return {
        totalHits: existing.totalHits,
        timeToExpire: toPositiveSeconds(remainingHitsMs),
        isBlocked: true,
        timeToBlockExpire: toPositiveSeconds(remainingBlockMs),
      };
    }

    let entry: MemoryBucketEntry;
    if (!existing || existing.expiresAtMs <= nowMs) {
      if (this.buckets.size >= MEMORY_MAX_ENTRIES) {
        this.sweepExpired(nowMs);
      }
      entry = {
        totalHits: 1,
        expiresAtMs: nowMs + ttlMs,
        blockExpiresAtMs: 0,
      };
      this.buckets.set(storageKey, entry);
    } else {
      existing.totalHits += 1;
      existing.blockExpiresAtMs = 0;
      entry = existing;
    }

    const hitsTtlMs = Math.max(1, entry.expiresAtMs - nowMs);
    if (entry.totalHits > limit) {
      if (blockMs > 0) {
        entry.blockExpiresAtMs = nowMs + blockMs;
        // 冷却期结束后重置窗口，与 Redis Lua 的 DEL hitsKey 语义一致。
        entry.expiresAtMs = nowMs;
        return {
          totalHits: entry.totalHits,
          timeToExpire: toPositiveSeconds(hitsTtlMs),
          isBlocked: true,
          timeToBlockExpire: toPositiveSeconds(blockMs),
        };
      }
      return {
        totalHits: entry.totalHits,
        timeToExpire: toPositiveSeconds(hitsTtlMs),
        isBlocked: true,
        timeToBlockExpire: toPositiveSeconds(hitsTtlMs),
      };
    }

    return {
      totalHits: entry.totalHits,
      timeToExpire: toPositiveSeconds(hitsTtlMs),
      isBlocked: false,
      timeToBlockExpire: 0,
    };
  }

  private sweepExpired(nowMs: number): void {
    for (const [storageKey, entry] of this.buckets) {
      if (entry.expiresAtMs <= nowMs && entry.blockExpiresAtMs <= nowMs) {
        this.buckets.delete(storageKey);
      }
    }
  }

  shutdown(): void {
    clearInterval(this.sweepTimer);
    this.buckets.clear();
  }
}

@Injectable()
export class RedisRateLimitStorage implements OnApplicationShutdown {
  private readonly keyPrefix: string;
  private readonly fallback = new MemoryRateLimitFallback();

  constructor(
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: RedisRateLimitEvalClient | null,
    config: AppConfigService,
    @Optional() private readonly logger?: AppLoggerService,
  ) {
    this.keyPrefix = config.redis.keyPrefix;
  }

  async increment(
    key: string,
    ttlMs: number,
    limit: number,
    blockDurationMs: number,
    ruleKey: string,
    nowMs: number = Date.now(),
  ): Promise<RateLimitStorageRecord> {
    const normalizedTtlMs = Math.max(1, Math.trunc(ttlMs));
    const normalizedBlockMs = Math.max(0, Math.trunc(blockDurationMs));

    if (!this.redis) {
      return this.fallback.increment(
        key,
        normalizedTtlMs,
        limit,
        normalizedBlockMs,
        ruleKey,
        nowMs,
      );
    }

    // 同一 ruleKey+key 的 hits/block 共用 Hash Tag，确保 Redis Cluster 下 Lua 双键同槽无 CROSSSLOT。
    const baseKey = `${this.keyPrefix}:rl:bucket:{${ruleKey}:${key}}`;
    const hitsKey = `${baseKey}:hits`;
    const blockKey = `${baseKey}:block`;

    try {
      const result = await this.redis.eval(
        INCREMENT_LUA,
        2,
        hitsKey,
        blockKey,
        normalizedTtlMs,
        limit,
        normalizedBlockMs,
      );
      const parsed = parseLuaRecord(result);
      if (parsed) {
        return parsed;
      }
      this.logger?.warn('Redis 限流脚本返回格式异常，已降级本地内存限流', {
        event: 'rate_limit.redis_fallback',
        ruleKey,
      });
    } catch (error: unknown) {
      this.logger?.warn('Redis 限流执行异常，已降级本地内存限流', {
        event: 'rate_limit.redis_fallback',
        ruleKey,
        error,
      });
    }

    return this.fallback.increment(key, normalizedTtlMs, limit, normalizedBlockMs, ruleKey, nowMs);
  }

  onApplicationShutdown(): void {
    this.fallback.shutdown();
  }
}

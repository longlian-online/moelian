import { OnApplicationShutdown } from '@nestjs/common';
import { ThrottlerStorageService } from '@nestjs/throttler';
import type { ThrottlerStorage } from '@nestjs/throttler';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';

type ThrottlerRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

export interface RedisThrottlerEvalClient {
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
}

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

const parseLuaRecord = (raw: unknown): ThrottlerRecord | null => {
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

export class RedisThrottlerStorage implements ThrottlerStorage, OnApplicationShutdown {
  private readonly keyPrefix: string;
  private readonly fallback = new ThrottlerStorageService();

  constructor(
    private readonly redis: RedisThrottlerEvalClient | null,
    config: AppConfigService,
    private readonly logger?: AppLoggerService,
  ) {
    this.keyPrefix = config.redis.keyPrefix;
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerRecord> {
    if (!this.redis) {
      return this.fallback.increment(key, ttl, limit, blockDuration, throttlerName);
    }

    // 同一 key 的 hits/block 共用 Hash Tag，确保 Redis Cluster 下 Lua 双键同槽无 CROSSSLOT。
    const baseKey = `${this.keyPrefix}:throttle:{${throttlerName}:${key}}`;
    const hitsKey = `${baseKey}:hits`;
    const blockKey = `${baseKey}:block`;
    const ttlMs = Math.max(1, Math.trunc(ttl));
    const blockMs = Math.max(0, Math.trunc(blockDuration));

    try {
      const result = await this.redis.eval(
        INCREMENT_LUA,
        2,
        hitsKey,
        blockKey,
        ttlMs,
        limit,
        blockMs,
      );
      const parsed = parseLuaRecord(result);
      if (parsed) {
        return parsed;
      }
      this.logger?.warn('Redis 限流脚本返回格式异常，已降级本地内存限流', {
        event: 'throttle.redis_fallback',
      });
    } catch (error: unknown) {
      this.logger?.warn('Redis 限流执行异常，已降级本地内存限流', {
        event: 'throttle.redis_fallback',
        error,
      });
    }

    return this.fallback.increment(key, ttl, limit, blockDuration, throttlerName);
  }

  onApplicationShutdown(): void {
    this.fallback.onApplicationShutdown();
  }
}

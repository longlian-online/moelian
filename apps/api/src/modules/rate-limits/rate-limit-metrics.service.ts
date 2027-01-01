import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import type {
  AdminRateLimitLiveBudget,
  AdminRateLimitMetricsOutput,
  AdminRateLimitMetricsQuery,
  AdminRateLimitTopActiveIp,
  AdminRateLimitTopBlockedIp,
  AdminRateLimitTrendPoint,
  AdminRateLimitVersionMarker,
} from '@moelian/contracts/admin';
import {
  DAY_MS,
  GLOBAL_DEFAULT_RULE_KEY,
  resolveEffectiveRateLimitRule,
} from '@moelian/contracts/common';
import type { DynamicRateLimitConfig } from '@moelian/contracts/common';

import {
  buildLastDayDescriptors,
  buildLastHourDescriptors,
  computePercentile,
  parseNonNegativeInt,
  parseZSetWithScores,
  resolveRuleBudgetState,
  toSiteDayBucket,
  toSiteHourBucket,
} from './rate-limit-bucket.helper.ts';
import { RateLimitConfigService } from './rate-limit-config.service.ts';
import {
  buildBlockedHllKey,
  buildHourlyMetricsKey,
  buildTopActivePeakKey,
  buildTopActiveZSetKey,
  buildTopBlockedLastHitKey,
  buildTopBlockedZSetKey,
  METRIC_FIELD_ALLOWED,
  METRIC_FIELD_BLOCKED,
  RATE_LIMIT_DAILY_DETAIL_TTL_SECONDS,
  RATE_LIMIT_EVENING_END_HOUR,
  RATE_LIMIT_EVENING_START_HOUR,
  RATE_LIMIT_HISTORY_WINDOW_HOURS,
  RATE_LIMIT_HOURLY_BUCKET_TTL_SECONDS,
  RATE_LIMIT_RECENT_DAYS,
  RATE_LIMIT_RECENT_HOURS,
  RATE_LIMIT_TOP_IP_FETCH_LIMIT,
  RATE_LIMIT_TOP_IP_LIMIT,
} from './rate-limits.constants.ts';

interface HourlyCounterRow {
  allowed: number;
  blocked: number;
}

const UPDATE_PEAK_HASH_LUA = `
local key = KEYS[1]
local field = ARGV[1]
local nextVal = tonumber(ARGV[2]) or 0
local ttlSec = tonumber(ARGV[3]) or 172800
local current = tonumber(redis.call('HGET', key, field)) or 0
if nextVal > current then
  redis.call('HSET', key, field, tostring(nextVal))
end
redis.call('EXPIRE', key, ttlSec)
return 1
`;

const toHourlyCounterRow = (raw: unknown): HourlyCounterRow => {
  if (typeof raw !== 'object' || raw === null) {
    return { allowed: 0, blocked: 0 };
  }
  const allowedRaw: unknown = Reflect.get(raw, METRIC_FIELD_ALLOWED);
  const blockedRaw: unknown = Reflect.get(raw, METRIC_FIELD_BLOCKED);
  return {
    allowed: parseNonNegativeInt(typeof allowedRaw === 'string' ? allowedRaw : undefined),
    blocked: parseNonNegativeInt(typeof blockedRaw === 'string' ? blockedRaw : undefined),
  };
};

const mergeTopIpCounts = (
  todayItems: ReadonlyArray<{ member: string; score: number }>,
  yesterdayItems: ReadonlyArray<{ member: string; score: number }>,
): Array<{ ip: string; count: number }> => {
  const merged = new Map<string, number>();
  for (const item of todayItems) {
    merged.set(item.member, (merged.get(item.member) ?? 0) + item.score);
  }
  for (const item of yesterdayItems) {
    merged.set(item.member, (merged.get(item.member) ?? 0) + item.score);
  }
  return Array.from(merged.entries(), ([ip, count]) => ({ ip, count })).toSorted(
    (left, right) => right.count - left.count || left.ip.localeCompare(right.ip),
  );
};

const toIsoTimestampOrNull = (epochMs: number): string | null => {
  if (!Number.isFinite(epochMs) || epochMs <= 0) {
    return null;
  }
  const date = new Date(epochMs);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

@Injectable()
export class RateLimitMetricsService {
  private readonly fallbackHourlyCounters = new Map<string, HourlyCounterRow>();

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
    private readonly envConfig: AppConfigService,
    private readonly configService: RateLimitConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  private get keyPrefix(): string {
    return this.envConfig.redis.keyPrefix;
  }

  async getCurrentHourRequests(ruleKey: string, nowMs: number = Date.now()): Promise<number> {
    const hourBucket = toSiteHourBucket(nowMs);
    if (!this.redis) {
      return this.fallbackHourlyCounters.get(`${ruleKey}:${hourBucket}`)?.allowed ?? 0;
    }
    try {
      const raw = await this.redis.hget(
        buildHourlyMetricsKey(this.keyPrefix, ruleKey, hourBucket),
        METRIC_FIELD_ALLOWED,
      );
      return parseNonNegativeInt(raw);
    } catch (error: unknown) {
      this.logger.warn('访问防护当前小时水位读取降级', {
        event: 'rate_limit.metrics_degraded',
        op: 'get_current_hour',
        ruleKey,
        error,
      });
      return 0;
    }
  }

  async recordAllowed(
    ruleKey: string,
    ip: string,
    windowHits: number,
    nowMs: number = Date.now(),
  ): Promise<void> {
    const hourBucket = toSiteHourBucket(nowMs);
    if (!this.redis) {
      this.bumpFallbackHourlyCounter(ruleKey, hourBucket, 'allowed');
      return;
    }

    const dayBucket = toSiteDayBucket(nowMs);
    const hourlyKey = buildHourlyMetricsKey(this.keyPrefix, ruleKey, hourBucket);
    const topActiveKey = buildTopActiveZSetKey(this.keyPrefix, ruleKey, dayBucket);
    const topActivePeakKey = buildTopActivePeakKey(this.keyPrefix, ruleKey, dayBucket);

    try {
      const pipeline = this.redis.pipeline();
      pipeline.hincrby(hourlyKey, METRIC_FIELD_ALLOWED, 1);
      pipeline.expire(hourlyKey, RATE_LIMIT_HOURLY_BUCKET_TTL_SECONDS);
      pipeline.zincrby(topActiveKey, 1, ip);
      pipeline.expire(topActiveKey, RATE_LIMIT_DAILY_DETAIL_TTL_SECONDS);
      pipeline.eval(
        UPDATE_PEAK_HASH_LUA,
        1,
        topActivePeakKey,
        ip,
        Math.max(1, Math.trunc(windowHits)),
        RATE_LIMIT_DAILY_DETAIL_TTL_SECONDS,
      );
      await pipeline.exec();
    } catch (error: unknown) {
      this.logger.warn('访问防护放行遥测写入降级', {
        event: 'rate_limit.metrics_degraded',
        op: 'record_allowed',
        ruleKey,
        error,
      });
    }
  }

  async recordBlocked(ruleKey: string, ip: string, nowMs: number = Date.now()): Promise<void> {
    const hourBucket = toSiteHourBucket(nowMs);
    if (!this.redis) {
      this.bumpFallbackHourlyCounter(ruleKey, hourBucket, 'blocked');
      return;
    }

    const dayBucket = toSiteDayBucket(nowMs);
    const hourlyKey = buildHourlyMetricsKey(this.keyPrefix, ruleKey, hourBucket);
    const hllKey = buildBlockedHllKey(this.keyPrefix, ruleKey, hourBucket);
    const topBlockedKey = buildTopBlockedZSetKey(this.keyPrefix, ruleKey, dayBucket);
    const topBlockedLastKey = buildTopBlockedLastHitKey(this.keyPrefix, ruleKey, dayBucket);

    try {
      const pipeline = this.redis.pipeline();
      pipeline.hincrby(hourlyKey, METRIC_FIELD_BLOCKED, 1);
      pipeline.expire(hourlyKey, RATE_LIMIT_HOURLY_BUCKET_TTL_SECONDS);
      pipeline.pfadd(hllKey, ip);
      pipeline.expire(hllKey, RATE_LIMIT_DAILY_DETAIL_TTL_SECONDS);
      pipeline.zincrby(topBlockedKey, 1, ip);
      pipeline.expire(topBlockedKey, RATE_LIMIT_DAILY_DETAIL_TTL_SECONDS);
      pipeline.hset(topBlockedLastKey, ip, String(nowMs));
      pipeline.expire(topBlockedLastKey, RATE_LIMIT_DAILY_DETAIL_TTL_SECONDS);
      await pipeline.exec();
    } catch (error: unknown) {
      this.logger.warn('访问防护拦截遥测写入降级', {
        event: 'rate_limit.metrics_degraded',
        op: 'record_blocked',
        ruleKey,
        error,
      });
    }
  }

  async getLiveBudgets(
    config: DynamicRateLimitConfig,
    nowMs: number = Date.now(),
  ): Promise<Array<AdminRateLimitLiveBudget>> {
    const targets = this.configService.catalog.flatMap((entry) => {
      const { rule } = resolveEffectiveRateLimitRule(
        entry.ruleKey,
        config,
        this.configService.catalogByKey,
      );
      const budget = rule.globalHourlyBudget;
      return budget?.enabled ? [{ entry, rule, budget }] : [];
    });

    if (targets.length === 0) {
      return [];
    }

    const recent24Buckets = buildLastHourDescriptors(nowMs, RATE_LIMIT_RECENT_HOURS).map(
      (item) => item.hourBucket,
    );
    const currentHourBucket = recent24Buckets.at(-1) ?? toSiteHourBucket(nowMs);

    const countersByRule = new Map<string, { currentHourRequests: number; blocked24h: number }>();

    if (!this.redis) {
      for (const { entry } of targets) {
        let blocked24h = 0;
        for (const bucket of recent24Buckets) {
          blocked24h += this.fallbackHourlyCounters.get(`${entry.ruleKey}:${bucket}`)?.blocked ?? 0;
        }
        const currentHourRequests =
          this.fallbackHourlyCounters.get(`${entry.ruleKey}:${currentHourBucket}`)?.allowed ?? 0;
        countersByRule.set(entry.ruleKey, { currentHourRequests, blocked24h });
      }
    } else {
      try {
        const pipeline = this.redis.pipeline();
        for (const { entry } of targets) {
          for (const bucket of recent24Buckets) {
            pipeline.hgetall(buildHourlyMetricsKey(this.keyPrefix, entry.ruleKey, bucket));
          }
        }
        const results = await pipeline.exec();
        const stride = recent24Buckets.length;
        targets.forEach(({ entry }, targetIndex) => {
          let blocked24h = 0;
          let currentHourRequests = 0;
          for (let i = 0; i < stride; i += 1) {
            const raw = results?.[targetIndex * stride + i];
            if (raw?.[0] !== null) continue;
            const row = toHourlyCounterRow(raw[1]);
            blocked24h += row.blocked;
            if (i === stride - 1) {
              currentHourRequests = row.allowed;
            }
          }
          countersByRule.set(entry.ruleKey, { currentHourRequests, blocked24h });
        });
      } catch (error: unknown) {
        this.logger.warn('访问防护实时预算水位读取降级', {
          event: 'rate_limit.metrics_degraded',
          op: 'get_live_budgets',
          error,
        });
      }
    }

    return targets
      .map(({ entry, rule, budget }) => {
        const stats = countersByRule.get(entry.ruleKey) ?? {
          currentHourRequests: 0,
          blocked24h: 0,
        };
        return {
          ruleKey: entry.ruleKey,
          label: entry.label,
          unit: entry.unit,
          currentHourRequests: stats.currentHourRequests,
          softLimit: budget.softLimit,
          degradedPerIpLimit: budget.degradedPerIpLimit,
          hardLimit: budget.hardLimit,
          budgetState: resolveRuleBudgetState(rule, stats.currentHourRequests),
          blocked24h: stats.blocked24h,
        };
      })
      .toSorted(
        (left, right) =>
          right.currentHourRequests / right.softLimit - left.currentHourRequests / left.softLimit,
      );
  }

  async getAdminMetrics(
    query: AdminRateLimitMetricsQuery,
    nowMs: number = Date.now(),
  ): Promise<AdminRateLimitMetricsOutput> {
    const entry = this.configService.getCatalogEntryOrThrow(query.ruleKey);
    const [{ config }, versionsPage] = await Promise.all([
      this.configService.getActiveConfig(),
      this.configService.listVersions({ page: 1, limit: 50 }),
    ]);

    const { rule, source } = resolveEffectiveRateLimitRule(
      entry.ruleKey,
      config,
      this.configService.catalogByKey,
    );

    const hourDescriptors = buildLastHourDescriptors(nowMs, RATE_LIMIT_HISTORY_WINDOW_HOURS);
    const recent24Descriptors = hourDescriptors.slice(-RATE_LIMIT_RECENT_HOURS);
    const dayDescriptors = buildLastDayDescriptors(nowMs, RATE_LIMIT_RECENT_DAYS);
    const todayBucket = toSiteDayBucket(nowMs);
    const yesterdayBucket = toSiteDayBucket(nowMs - DAY_MS);

    const { hourlyMap, blockedUniqueIps24h, topBlockedIps, topActiveIps } =
      await this.readRedisMetricsSnapshot(
        entry.ruleKey,
        hourDescriptors.map((item) => item.hourBucket),
        recent24Descriptors.map((item) => item.hourBucket),
        todayBucket,
        yesterdayBucket,
      );

    const currentHourBucket = hourDescriptors.at(-1)?.hourBucket ?? toSiteHourBucket(nowMs);
    const currentHourRequests = this.redis
      ? (hourlyMap.get(currentHourBucket)?.allowed ?? 0)
      : (this.fallbackHourlyCounters.get(`${entry.ruleKey}:${currentHourBucket}`)?.allowed ?? 0);

    let collectedHours = 0;
    let peak7dHour = 0;
    let total7dRequests = 0;
    let total7dBlocked = 0;
    let eveningSum = 0;
    let eveningCount = 0;
    const collectedHourlyTotals: Array<number> = [];

    for (const descriptor of hourDescriptors) {
      const row = hourlyMap.get(descriptor.hourBucket);
      if (!row) continue;
      const hasActivity = row.allowed > 0 || row.blocked > 0;
      if (hasActivity) {
        collectedHours += 1;
        collectedHourlyTotals.push(row.allowed);
        if (
          descriptor.hourNumber >= RATE_LIMIT_EVENING_START_HOUR &&
          descriptor.hourNumber <= RATE_LIMIT_EVENING_END_HOUR
        ) {
          eveningSum += row.allowed;
          eveningCount += 1;
        }
      }
      if (row.allowed > peak7dHour) {
        peak7dHour = row.allowed;
      }
      total7dRequests += row.allowed;
      total7dBlocked += row.blocked;
    }

    let totalRequests24h = 0;
    let blocked24h = 0;
    for (const descriptor of recent24Descriptors) {
      const row = hourlyMap.get(descriptor.hourBucket);
      if (!row) continue;
      totalRequests24h += row.allowed;
      blocked24h += row.blocked;
    }

    const trend: Array<AdminRateLimitTrendPoint> =
      query.range === '24h'
        ? recent24Descriptors.map((descriptor) => {
            const row = hourlyMap.get(descriptor.hourBucket);
            const requests = row?.allowed ?? 0;
            return {
              bucket: descriptor.hourBucket,
              label: descriptor.label,
              requests,
              blockedRequests: row?.blocked ?? 0,
              peakHourRequests: requests,
            };
          })
        : dayDescriptors.map((day) => {
            let requests = 0;
            let blockedRequests = 0;
            let peakHourRequests = 0;
            for (const hourBucket of day.hourBuckets) {
              const row = hourlyMap.get(hourBucket);
              if (!row) continue;
              requests += row.allowed;
              blockedRequests += row.blocked;
              if (row.allowed > peakHourRequests) {
                peakHourRequests = row.allowed;
              }
            }
            return {
              bucket: day.dayBucket,
              label: day.label,
              requests,
              blockedRequests,
              peakHourRequests,
            };
          });

    const displayedBuckets = new Set(trend.map((point) => point.bucket));
    const versionMarkers: Array<AdminRateLimitVersionMarker> = versionsPage.items
      .filter((item) => {
        if (item.changedKeys.includes(entry.ruleKey)) return true;
        if (source === 'global_default' && item.changedKeys.includes(GLOBAL_DEFAULT_RULE_KEY)) {
          return true;
        }
        return item.changedKeys.length === 0;
      })
      .map((item) => ({
        version: item.version,
        bucket:
          query.range === '24h'
            ? toSiteHourBucket(item.createdAt)
            : toSiteDayBucket(item.createdAt),
        createdAt: item.createdAt,
        summary: item.summary,
        note: item.note,
      }))
      .filter((marker) => displayedBuckets.has(marker.bucket))
      .toReversed();

    const total7dAttempts = total7dRequests + total7dBlocked;
    const budget = rule.globalHourlyBudget;

    return {
      ruleKey: entry.ruleKey,
      ruleLabel: entry.label,
      unit: entry.unit,
      range: query.range,
      generatedAt: new Date(nowMs).toISOString(),
      collectedHours,
      summary: {
        currentHourRequests,
        hourlySoftLimit: budget?.enabled ? budget.softLimit : null,
        hourlyHardLimit: budget?.enabled ? budget.hardLimit : null,
        budgetState: resolveRuleBudgetState(rule, currentHourRequests),
        blocked24h,
        blockedUniqueIps24h,
        totalRequests24h,
        peak7dHour,
        p957dHour: computePercentile(collectedHourlyTotals, 95),
        eveningAvg7dHour: eveningCount > 0 ? Math.round(eveningSum / eveningCount) : 0,
        blockRate7d: total7dAttempts > 0 ? total7dBlocked / total7dAttempts : null,
      },
      trend,
      versionMarkers,
      topBlockedIps,
      topActiveIps,
    };
  }

  private bumpFallbackHourlyCounter(
    ruleKey: string,
    hourBucket: string,
    field: 'allowed' | 'blocked',
  ): void {
    const key = `${ruleKey}:${hourBucket}`;
    const existing = this.fallbackHourlyCounters.get(key) ?? { allowed: 0, blocked: 0 };
    existing[field] += 1;
    this.fallbackHourlyCounters.set(key, existing);
    if (this.fallbackHourlyCounters.size > 128) {
      for (const mapKey of this.fallbackHourlyCounters.keys()) {
        if (!mapKey.endsWith(`:${hourBucket}`)) {
          this.fallbackHourlyCounters.delete(mapKey);
        }
      }
    }
  }

  private async readRedisMetricsSnapshot(
    ruleKey: string,
    hourBuckets: ReadonlyArray<string>,
    recent24HourBuckets: ReadonlyArray<string>,
    todayBucket: string,
    yesterdayBucket: string,
  ): Promise<{
    hourlyMap: Map<string, HourlyCounterRow>;
    blockedUniqueIps24h: number;
    topBlockedIps: Array<AdminRateLimitTopBlockedIp>;
    topActiveIps: Array<AdminRateLimitTopActiveIp>;
  }> {
    const hourlyMap = new Map<string, HourlyCounterRow>();
    if (!this.redis) {
      for (const bucket of hourBuckets) {
        const row = this.fallbackHourlyCounters.get(`${ruleKey}:${bucket}`);
        if (row) {
          hourlyMap.set(bucket, row);
        }
      }
      return {
        hourlyMap,
        blockedUniqueIps24h: 0,
        topBlockedIps: [],
        topActiveIps: [],
      };
    }

    try {
      const pipeline = this.redis.pipeline();
      for (const hourBucket of hourBuckets) {
        pipeline.hgetall(buildHourlyMetricsKey(this.keyPrefix, ruleKey, hourBucket));
      }
      const hllKeys = recent24HourBuckets.map((hourBucket) =>
        buildBlockedHllKey(this.keyPrefix, ruleKey, hourBucket),
      );
      if (hllKeys.length > 0) {
        pipeline.pfcount(...hllKeys);
      }

      const todayBlockedKey = buildTopBlockedZSetKey(this.keyPrefix, ruleKey, todayBucket);
      const yesterdayBlockedKey = buildTopBlockedZSetKey(this.keyPrefix, ruleKey, yesterdayBucket);
      const todayActiveKey = buildTopActiveZSetKey(this.keyPrefix, ruleKey, todayBucket);
      const yesterdayActiveKey = buildTopActiveZSetKey(this.keyPrefix, ruleKey, yesterdayBucket);

      pipeline.zrevrange(todayBlockedKey, 0, RATE_LIMIT_TOP_IP_FETCH_LIMIT - 1, 'WITHSCORES');
      pipeline.zrevrange(yesterdayBlockedKey, 0, RATE_LIMIT_TOP_IP_FETCH_LIMIT - 1, 'WITHSCORES');
      pipeline.zrevrange(todayActiveKey, 0, RATE_LIMIT_TOP_IP_FETCH_LIMIT - 1, 'WITHSCORES');
      pipeline.zrevrange(yesterdayActiveKey, 0, RATE_LIMIT_TOP_IP_FETCH_LIMIT - 1, 'WITHSCORES');

      const results = await pipeline.exec();
      if (!results) {
        return {
          hourlyMap,
          blockedUniqueIps24h: 0,
          topBlockedIps: [],
          topActiveIps: [],
        };
      }

      for (let index = 0; index < hourBuckets.length; index += 1) {
        const bucket = hourBuckets[index];
        const entry = results[index];
        if (!bucket || entry?.[0] !== null) continue;
        hourlyMap.set(bucket, toHourlyCounterRow(entry[1]));
      }

      let cursor = hourBuckets.length;
      let blockedUniqueIps24h = 0;
      if (hllKeys.length > 0) {
        const hllResult = results[cursor];
        if (hllResult?.[0] === null && typeof hllResult[1] === 'number') {
          blockedUniqueIps24h = Math.max(0, Math.trunc(hllResult[1]));
        }
        cursor += 1;
      }

      const readZSetResult = (offset: number): Array<{ member: string; score: number }> => {
        const result = results[cursor + offset];
        if (result?.[0] !== null || !Array.isArray(result[1])) {
          return [];
        }
        return parseZSetWithScores(
          result[1].filter((item): item is string => typeof item === 'string'),
        );
      };

      const mergedBlocked = mergeTopIpCounts(readZSetResult(0), readZSetResult(1)).slice(
        0,
        RATE_LIMIT_TOP_IP_LIMIT,
      );
      const mergedActive = mergeTopIpCounts(readZSetResult(2), readZSetResult(3)).slice(
        0,
        RATE_LIMIT_TOP_IP_LIMIT,
      );

      const [topBlockedIps, topActiveIps] = await Promise.all([
        this.hydrateTopBlockedIps(ruleKey, mergedBlocked, todayBucket, yesterdayBucket),
        this.hydrateTopActiveIps(ruleKey, mergedActive, todayBucket, yesterdayBucket),
      ]);

      return {
        hourlyMap,
        blockedUniqueIps24h,
        topBlockedIps,
        topActiveIps,
      };
    } catch (error: unknown) {
      this.logger.warn('访问防护指标聚合读取降级', {
        event: 'rate_limit.metrics_degraded',
        op: 'get_admin_metrics',
        ruleKey,
        error,
      });
      return {
        hourlyMap,
        blockedUniqueIps24h: 0,
        topBlockedIps: [],
        topActiveIps: [],
      };
    }
  }

  private async hydrateTopBlockedIps(
    ruleKey: string,
    items: ReadonlyArray<{ ip: string; count: number }>,
    todayBucket: string,
    yesterdayBucket: string,
  ): Promise<Array<AdminRateLimitTopBlockedIp>> {
    if (!this.redis || items.length === 0) {
      return [];
    }
    const ips = items.map((item) => item.ip);
    const [todayRaw, yesterdayRaw] = await Promise.all([
      this.redis.hmget(buildTopBlockedLastHitKey(this.keyPrefix, ruleKey, todayBucket), ...ips),
      this.redis.hmget(buildTopBlockedLastHitKey(this.keyPrefix, ruleKey, yesterdayBucket), ...ips),
    ]);

    return items.map((item, index) => {
      const latestMs = Math.max(
        parseNonNegativeInt(todayRaw[index]),
        parseNonNegativeInt(yesterdayRaw[index]),
      );
      return {
        ip: item.ip,
        count: item.count,
        lastHitAt: toIsoTimestampOrNull(latestMs),
      };
    });
  }

  private async hydrateTopActiveIps(
    ruleKey: string,
    items: ReadonlyArray<{ ip: string; count: number }>,
    todayBucket: string,
    yesterdayBucket: string,
  ): Promise<Array<AdminRateLimitTopActiveIp>> {
    if (!this.redis || items.length === 0) {
      return [];
    }
    const ips = items.map((item) => item.ip);
    const todayPeakKey = buildTopActivePeakKey(this.keyPrefix, ruleKey, todayBucket);
    const yesterdayPeakKey = buildTopActivePeakKey(this.keyPrefix, ruleKey, yesterdayBucket);
    const todayBlockedKey = buildTopBlockedZSetKey(this.keyPrefix, ruleKey, todayBucket);
    const yesterdayBlockedKey = buildTopBlockedZSetKey(this.keyPrefix, ruleKey, yesterdayBucket);

    const pipeline = this.redis.pipeline();
    pipeline.hmget(todayPeakKey, ...ips);
    pipeline.hmget(yesterdayPeakKey, ...ips);
    for (const ip of ips) {
      pipeline.zscore(todayBlockedKey, ip);
      pipeline.zscore(yesterdayBlockedKey, ip);
    }

    const results = await pipeline.exec();
    const todayPeaks =
      results?.[0]?.[0] === null && Array.isArray(results[0][1]) ? results[0][1] : [];
    const yesterdayPeaks =
      results?.[1]?.[0] === null && Array.isArray(results[1][1]) ? results[1][1] : [];

    return items.map((item, index) => {
      const peakTodayRaw: unknown = todayPeaks[index];
      const peakYesterdayRaw: unknown = yesterdayPeaks[index];
      const peakPerMin = Math.max(
        parseNonNegativeInt(typeof peakTodayRaw === 'string' ? peakTodayRaw : undefined),
        parseNonNegativeInt(typeof peakYesterdayRaw === 'string' ? peakYesterdayRaw : undefined),
      );
      const todayBlockedScore = results?.[2 + index * 2];
      const yesterdayBlockedScore = results?.[2 + index * 2 + 1];
      const blockedCount =
        parseNonNegativeInt(
          todayBlockedScore?.[0] === null && typeof todayBlockedScore[1] === 'string'
            ? todayBlockedScore[1]
            : undefined,
        ) +
        parseNonNegativeInt(
          yesterdayBlockedScore?.[0] === null && typeof yesterdayBlockedScore[1] === 'string'
            ? yesterdayBlockedScore[1]
            : undefined,
        );
      return {
        ip: item.ip,
        count: item.count,
        peakPerMin,
        blockedCount,
      };
    });
  }
}

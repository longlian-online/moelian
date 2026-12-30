import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import type {
  AdminRateLimitMetricsOutput,
  AdminRateLimitMetricsQuery,
  AdminRateLimitTopBlockedIp,
  AdminRateLimitTopChapterIp,
  AdminRateLimitTrendPoint,
  AdminRateLimitVersionMarker,
} from '@moelian/contracts/admin';
import { DAY_MS } from '@moelian/contracts/common';

import {
  buildLastDayDescriptors,
  buildLastHourDescriptors,
  computePercentile,
  formatRateLimitConfigSummary,
  parseNonNegativeInt,
  parseZSetWithScores,
  resolveBudgetState,
  toSiteDayBucket,
  toSiteHourBucket,
} from './rate-limit-bucket.helper.ts';
import { RateLimitConfigService } from './rate-limit-config.service.ts';
import {
  buildBlockedHllKey,
  buildHourlyMetricsKey,
  buildTopBlockedLastHitKey,
  buildTopBlockedZSetKey,
  buildTopChapterPeakKey,
  buildTopChapterZSetKey,
  METRIC_FIELD_CHAPTER_429,
  METRIC_FIELD_CHAPTER_TOTAL,
  METRIC_FIELD_WORK_DETAIL_429,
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
  chapterTotal: number;
  chapter429: number;
  workDetail429: number;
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
    return { chapterTotal: 0, chapter429: 0, workDetail429: 0 };
  }
  const chapterTotalRaw: unknown = Reflect.get(raw, METRIC_FIELD_CHAPTER_TOTAL);
  const chapter429Raw: unknown = Reflect.get(raw, METRIC_FIELD_CHAPTER_429);
  const workDetail429Raw: unknown = Reflect.get(raw, METRIC_FIELD_WORK_DETAIL_429);
  return {
    chapterTotal: parseNonNegativeInt(
      typeof chapterTotalRaw === 'string' ? chapterTotalRaw : undefined,
    ),
    chapter429: parseNonNegativeInt(typeof chapter429Raw === 'string' ? chapter429Raw : undefined),
    workDetail429: parseNonNegativeInt(
      typeof workDetail429Raw === 'string' ? workDetail429Raw : undefined,
    ),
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

/** 访问防护遥测服务：在 Redis 维护 7 天小时桶、24h HLL 与 Top IP，零新增数据库表。 */
@Injectable()
export class RateLimitMetricsService {
  private readonly fallbackHourlyChapterRequests = new Map<string, number>();

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
    private readonly envConfig: AppConfigService,
    private readonly configService: RateLimitConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  private get keyPrefix(): string {
    return this.envConfig.redis.keyPrefix;
  }

  async getCurrentHourChapterRequests(nowMs: number = Date.now()): Promise<number> {
    const hourBucket = toSiteHourBucket(nowMs);
    if (!this.redis) {
      return this.fallbackHourlyChapterRequests.get(hourBucket) ?? 0;
    }
    try {
      const raw = await this.redis.hget(
        buildHourlyMetricsKey(this.keyPrefix, hourBucket),
        METRIC_FIELD_CHAPTER_TOTAL,
      );
      return parseNonNegativeInt(raw);
    } catch (error: unknown) {
      this.logger.warn('访问防护当前小时水位读取降级', {
        event: 'rate_limit.metrics_degraded',
        op: 'get_current_hour',
        error,
      });
      return 0;
    }
  }

  async recordChapterAllowed(
    ip: string,
    windowHits: number,
    nowMs: number = Date.now(),
  ): Promise<void> {
    const hourBucket = toSiteHourBucket(nowMs);
    if (!this.redis) {
      this.bumpFallbackHourlyCounter(hourBucket);
      return;
    }

    const dayBucket = toSiteDayBucket(nowMs);
    const hourlyKey = buildHourlyMetricsKey(this.keyPrefix, hourBucket);
    const topChapterKey = buildTopChapterZSetKey(this.keyPrefix, dayBucket);
    const topChapterPeakKey = buildTopChapterPeakKey(this.keyPrefix, dayBucket);

    try {
      const pipeline = this.redis.pipeline();
      pipeline.hincrby(hourlyKey, METRIC_FIELD_CHAPTER_TOTAL, 1);
      pipeline.expire(hourlyKey, RATE_LIMIT_HOURLY_BUCKET_TTL_SECONDS);
      pipeline.zincrby(topChapterKey, 1, ip);
      pipeline.expire(topChapterKey, RATE_LIMIT_DAILY_DETAIL_TTL_SECONDS);
      pipeline.eval(
        UPDATE_PEAK_HASH_LUA,
        1,
        topChapterPeakKey,
        ip,
        Math.max(1, Math.trunc(windowHits)),
        RATE_LIMIT_DAILY_DETAIL_TTL_SECONDS,
      );
      await pipeline.exec();
    } catch (error: unknown) {
      this.logger.warn('访问防护放行遥测写入降级', {
        event: 'rate_limit.metrics_degraded',
        op: 'record_chapter_allowed',
        error,
      });
    }
  }

  async recordChapterBlocked(ip: string, nowMs: number = Date.now()): Promise<void> {
    await this.recordBlockedMetric(ip, METRIC_FIELD_CHAPTER_429, nowMs);
  }

  async recordWorkDetailBlocked(ip: string, nowMs: number = Date.now()): Promise<void> {
    await this.recordBlockedMetric(ip, METRIC_FIELD_WORK_DETAIL_429, nowMs);
  }

  async getAdminMetrics(
    query: AdminRateLimitMetricsQuery,
    nowMs: number = Date.now(),
  ): Promise<AdminRateLimitMetricsOutput> {
    const [{ config }, versionsPage] = await Promise.all([
      this.configService.getActiveConfig(),
      this.configService.listVersions({ page: 1, limit: 50 }),
    ]);

    const hourDescriptors = buildLastHourDescriptors(nowMs, RATE_LIMIT_HISTORY_WINDOW_HOURS);
    const recent24Descriptors = hourDescriptors.slice(-RATE_LIMIT_RECENT_HOURS);
    const dayDescriptors = buildLastDayDescriptors(nowMs, RATE_LIMIT_RECENT_DAYS);
    const todayBucket = toSiteDayBucket(nowMs);
    const yesterdayBucket = toSiteDayBucket(nowMs - DAY_MS);

    const { hourlyMap, blockedUniqueIps24h, topBlockedIps, topChapterIps } =
      await this.readRedisMetricsSnapshot(
        hourDescriptors.map((item) => item.hourBucket),
        recent24Descriptors.map((item) => item.hourBucket),
        todayBucket,
        yesterdayBucket,
      );

    const currentHourBucket = hourDescriptors.at(-1)?.hourBucket ?? toSiteHourBucket(nowMs);
    const currentHourRequests = this.redis
      ? (hourlyMap.get(currentHourBucket)?.chapterTotal ?? 0)
      : (this.fallbackHourlyChapterRequests.get(currentHourBucket) ?? 0);

    let collectedHours = 0;
    let peak7dHour = 0;
    let total7dChapterRequests = 0;
    let total7dChapter429 = 0;
    let eveningSum = 0;
    let eveningCount = 0;
    const collectedHourlyChapterTotals: Array<number> = [];

    for (const descriptor of hourDescriptors) {
      const row = hourlyMap.get(descriptor.hourBucket);
      if (!row) continue;
      const hasActivity = row.chapterTotal > 0 || row.chapter429 > 0 || row.workDetail429 > 0;
      if (hasActivity) {
        collectedHours += 1;
        collectedHourlyChapterTotals.push(row.chapterTotal);
        if (
          descriptor.hourNumber >= RATE_LIMIT_EVENING_START_HOUR &&
          descriptor.hourNumber <= RATE_LIMIT_EVENING_END_HOUR
        ) {
          eveningSum += row.chapterTotal;
          eveningCount += 1;
        }
      }
      if (row.chapterTotal > peak7dHour) {
        peak7dHour = row.chapterTotal;
      }
      total7dChapterRequests += row.chapterTotal;
      total7dChapter429 += row.chapter429;
    }

    let totalChapterRequests24h = 0;
    let blocked24h = 0;
    let workDetailBlocked24h = 0;
    for (const descriptor of recent24Descriptors) {
      const row = hourlyMap.get(descriptor.hourBucket);
      if (!row) continue;
      totalChapterRequests24h += row.chapterTotal;
      blocked24h += row.chapter429;
      workDetailBlocked24h += row.workDetail429;
    }

    const trend: Array<AdminRateLimitTrendPoint> =
      query.range === '24h'
        ? recent24Descriptors.map((descriptor) => {
            const row = hourlyMap.get(descriptor.hourBucket);
            const chapterRequests = row?.chapterTotal ?? 0;
            return {
              bucket: descriptor.hourBucket,
              label: descriptor.label,
              chapterRequests,
              blockedChapterRequests: row?.chapter429 ?? 0,
              peakHourRequests: chapterRequests,
            };
          })
        : dayDescriptors.map((day) => {
            let chapterRequests = 0;
            let blockedChapterRequests = 0;
            let peakHourRequests = 0;
            for (const hourBucket of day.hourBuckets) {
              const row = hourlyMap.get(hourBucket);
              if (!row) continue;
              chapterRequests += row.chapterTotal;
              blockedChapterRequests += row.chapter429;
              if (row.chapterTotal > peakHourRequests) {
                peakHourRequests = row.chapterTotal;
              }
            }
            return {
              bucket: day.dayBucket,
              label: day.label,
              chapterRequests,
              blockedChapterRequests,
              peakHourRequests,
            };
          });

    const displayedBuckets = new Set(trend.map((point) => point.bucket));
    const versionMarkers: Array<AdminRateLimitVersionMarker> = versionsPage.items
      .map((item) => ({
        version: item.version,
        bucket:
          query.range === '24h'
            ? toSiteHourBucket(item.createdAt)
            : toSiteDayBucket(item.createdAt),
        createdAt: item.createdAt,
        summary: formatRateLimitConfigSummary(item.config),
        note: item.note,
      }))
      .filter((marker) => displayedBuckets.has(marker.bucket))
      .toReversed();

    const total7dAttempts = total7dChapterRequests + total7dChapter429;

    return {
      range: query.range,
      generatedAt: new Date(nowMs).toISOString(),
      collectedHours,
      summary: {
        currentHourRequests,
        hourlySoftLimit: config.chapterGlobalBudget.hourlySoftLimit,
        hourlyHardLimit: config.chapterGlobalBudget.hourlyHardLimit,
        budgetState: resolveBudgetState(config, currentHourRequests),
        blocked24h,
        blockedUniqueIps24h,
        totalChapterRequests24h,
        workDetailBlocked24h,
        peak7dHour,
        p957dHour: computePercentile(collectedHourlyChapterTotals, 95),
        eveningAvg7dHour: eveningCount > 0 ? Math.round(eveningSum / eveningCount) : 0,
        blockRate7d: total7dAttempts > 0 ? total7dChapter429 / total7dAttempts : null,
      },
      trend,
      versionMarkers,
      topBlockedIps,
      topChapterIps,
    };
  }

  private bumpFallbackHourlyCounter(hourBucket: string): void {
    const nextCount = (this.fallbackHourlyChapterRequests.get(hourBucket) ?? 0) + 1;
    this.fallbackHourlyChapterRequests.set(hourBucket, nextCount);
    if (this.fallbackHourlyChapterRequests.size > 4) {
      for (const key of this.fallbackHourlyChapterRequests.keys()) {
        if (key !== hourBucket) {
          this.fallbackHourlyChapterRequests.delete(key);
        }
      }
    }
  }

  private async recordBlockedMetric(
    ip: string,
    field: typeof METRIC_FIELD_CHAPTER_429 | typeof METRIC_FIELD_WORK_DETAIL_429,
    nowMs: number,
  ): Promise<void> {
    if (!this.redis) {
      return;
    }

    const hourBucket = toSiteHourBucket(nowMs);
    const dayBucket = toSiteDayBucket(nowMs);
    const hourlyKey = buildHourlyMetricsKey(this.keyPrefix, hourBucket);
    const hllKey = buildBlockedHllKey(this.keyPrefix, hourBucket);
    const topBlockedKey = buildTopBlockedZSetKey(this.keyPrefix, dayBucket);
    const topBlockedLastKey = buildTopBlockedLastHitKey(this.keyPrefix, dayBucket);

    try {
      const pipeline = this.redis.pipeline();
      pipeline.hincrby(hourlyKey, field, 1);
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
        field,
        error,
      });
    }
  }

  private async readRedisMetricsSnapshot(
    hourBuckets: ReadonlyArray<string>,
    recent24HourBuckets: ReadonlyArray<string>,
    todayBucket: string,
    yesterdayBucket: string,
  ): Promise<{
    hourlyMap: Map<string, HourlyCounterRow>;
    blockedUniqueIps24h: number;
    topBlockedIps: Array<AdminRateLimitTopBlockedIp>;
    topChapterIps: Array<AdminRateLimitTopChapterIp>;
  }> {
    const hourlyMap = new Map<string, HourlyCounterRow>();
    if (!this.redis) {
      return {
        hourlyMap,
        blockedUniqueIps24h: 0,
        topBlockedIps: [],
        topChapterIps: [],
      };
    }

    try {
      const pipeline = this.redis.pipeline();
      for (const hourBucket of hourBuckets) {
        pipeline.hgetall(buildHourlyMetricsKey(this.keyPrefix, hourBucket));
      }
      const hllKeys = recent24HourBuckets.map((hourBucket) =>
        buildBlockedHllKey(this.keyPrefix, hourBucket),
      );
      if (hllKeys.length > 0) {
        pipeline.pfcount(...hllKeys);
      }

      const todayBlockedKey = buildTopBlockedZSetKey(this.keyPrefix, todayBucket);
      const yesterdayBlockedKey = buildTopBlockedZSetKey(this.keyPrefix, yesterdayBucket);
      const todayChapterKey = buildTopChapterZSetKey(this.keyPrefix, todayBucket);
      const yesterdayChapterKey = buildTopChapterZSetKey(this.keyPrefix, yesterdayBucket);

      pipeline.zrevrange(todayBlockedKey, 0, RATE_LIMIT_TOP_IP_FETCH_LIMIT - 1, 'WITHSCORES');
      pipeline.zrevrange(yesterdayBlockedKey, 0, RATE_LIMIT_TOP_IP_FETCH_LIMIT - 1, 'WITHSCORES');
      pipeline.zrevrange(todayChapterKey, 0, RATE_LIMIT_TOP_IP_FETCH_LIMIT - 1, 'WITHSCORES');
      pipeline.zrevrange(yesterdayChapterKey, 0, RATE_LIMIT_TOP_IP_FETCH_LIMIT - 1, 'WITHSCORES');

      const results = await pipeline.exec();
      if (!results) {
        return {
          hourlyMap,
          blockedUniqueIps24h: 0,
          topBlockedIps: [],
          topChapterIps: [],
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
      const mergedChapter = mergeTopIpCounts(readZSetResult(2), readZSetResult(3)).slice(
        0,
        RATE_LIMIT_TOP_IP_LIMIT,
      );

      const [topBlockedIps, topChapterIps] = await Promise.all([
        this.hydrateTopBlockedIps(mergedBlocked, todayBucket, yesterdayBucket),
        this.hydrateTopChapterIps(mergedChapter, todayBucket, yesterdayBucket),
      ]);

      return {
        hourlyMap,
        blockedUniqueIps24h,
        topBlockedIps,
        topChapterIps,
      };
    } catch (error: unknown) {
      this.logger.warn('访问防护指标聚合读取降级', {
        event: 'rate_limit.metrics_degraded',
        op: 'get_admin_metrics',
        error,
      });
      return {
        hourlyMap,
        blockedUniqueIps24h: 0,
        topBlockedIps: [],
        topChapterIps: [],
      };
    }
  }

  private async hydrateTopBlockedIps(
    items: ReadonlyArray<{ ip: string; count: number }>,
    todayBucket: string,
    yesterdayBucket: string,
  ): Promise<Array<AdminRateLimitTopBlockedIp>> {
    if (!this.redis || items.length === 0) {
      return [];
    }
    const ips = items.map((item) => item.ip);
    const [todayRaw, yesterdayRaw] = await Promise.all([
      this.redis.hmget(buildTopBlockedLastHitKey(this.keyPrefix, todayBucket), ...ips),
      this.redis.hmget(buildTopBlockedLastHitKey(this.keyPrefix, yesterdayBucket), ...ips),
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

  private async hydrateTopChapterIps(
    items: ReadonlyArray<{ ip: string; count: number }>,
    todayBucket: string,
    yesterdayBucket: string,
  ): Promise<Array<AdminRateLimitTopChapterIp>> {
    if (!this.redis || items.length === 0) {
      return [];
    }
    const ips = items.map((item) => item.ip);
    const todayPeakKey = buildTopChapterPeakKey(this.keyPrefix, todayBucket);
    const yesterdayPeakKey = buildTopChapterPeakKey(this.keyPrefix, yesterdayBucket);
    const todayBlockedKey = buildTopBlockedZSetKey(this.keyPrefix, todayBucket);
    const yesterdayBlockedKey = buildTopBlockedZSetKey(this.keyPrefix, yesterdayBucket);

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

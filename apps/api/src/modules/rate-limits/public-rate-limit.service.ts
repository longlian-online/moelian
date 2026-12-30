import { Inject, Injectable, OnApplicationShutdown, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { REDIS_CLIENT } from '#infra/redis/redis.tokens.ts';
import { PublicRateLimitEvaluatorRegistry } from '#infra/security/public-rate-limit-evaluator.ts';
import type {
  PublicRateLimitDecision,
  PublicRateLimitEvaluator,
} from '#infra/security/public-rate-limit-evaluator.ts';
import { RedisThrottlerStorage } from '#infra/security/redis-throttler.storage.ts';
import type { PublicRateLimitScope } from '@moelian/contracts/common';

import { secondsUntilNextHour } from './rate-limit-bucket.helper.ts';
import { RateLimitConfigService } from './rate-limit-config.service.ts';
import { RateLimitMetricsService } from './rate-limit-metrics.service.ts';
import {
  RATE_LIMIT_GLOBAL_RETRY_MAX_SECONDS,
  RATE_LIMIT_GLOBAL_RETRY_MIN_SECONDS,
} from './rate-limits.constants.ts';

const CHAPTER_THROTTLER_NAME = 'public:chapter';
const WORK_DETAIL_THROTTLER_NAME = 'public:work-detail';

/** 公开接口动态限流评估服务：执行单 IP 冷却窗口 + 全站小时预算软降级/硬熔断，并上报遥测。 */
@Injectable()
export class PublicRateLimitService implements PublicRateLimitEvaluator, OnApplicationShutdown {
  private readonly storage: RedisThrottlerStorage;

  constructor(
    private readonly configService: RateLimitConfigService,
    private readonly metricsService: RateLimitMetricsService,
    @Inject(REDIS_CLIENT) redis: Redis | null,
    envConfig: AppConfigService,
    logger: AppLoggerService,
    @Optional() evaluatorRegistry?: PublicRateLimitEvaluatorRegistry,
  ) {
    this.storage = new RedisThrottlerStorage(redis, envConfig, logger);
    evaluatorRegistry?.register(this);
  }

  async evaluate(
    scope: PublicRateLimitScope,
    ip: string,
    nowMs: number = Date.now(),
  ): Promise<PublicRateLimitDecision> {
    const { config } = await this.configService.getActiveConfig();

    if (scope === 'workDetail') {
      const rule = config.workDetailPerIp;
      if (!rule.enabled) {
        return { allowed: true };
      }
      const record = await this.storage.increment(
        ip,
        rule.windowSeconds * 1_000,
        rule.maxRequests,
        0,
        WORK_DETAIL_THROTTLER_NAME,
      );
      if (record.isBlocked) {
        await this.metricsService.recordWorkDetailBlocked(ip, nowMs);
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil(record.timeToBlockExpire)),
          scope: 'ip',
          message: '访问过于频繁，请稍后再试',
        };
      }
      return { allowed: true };
    }

    const budget = config.chapterGlobalBudget;
    const chapterRule = config.chapterPerIp;
    const currentHourRequests = budget.enabled
      ? await this.metricsService.getCurrentHourChapterRequests(nowMs)
      : 0;

    if (
      budget.enabled &&
      budget.hourlyHardLimit !== null &&
      currentHourRequests >= budget.hourlyHardLimit
    ) {
      const retryAfterSeconds = Math.max(
        RATE_LIMIT_GLOBAL_RETRY_MIN_SECONDS,
        Math.min(RATE_LIMIT_GLOBAL_RETRY_MAX_SECONDS, secondsUntilNextHour(nowMs)),
      );
      await this.metricsService.recordChapterBlocked(ip, nowMs);
      return {
        allowed: false,
        retryAfterSeconds,
        scope: 'global',
        message: '站点当前访问量较高，请稍后再试',
      };
    }

    const isSoftDegraded = budget.enabled && currentHourRequests >= budget.hourlySoftLimit;
    if (chapterRule.enabled || isSoftDegraded) {
      const effectiveLimit = isSoftDegraded
        ? Math.min(chapterRule.maxRequests, budget.degradedPerIpLimit)
        : chapterRule.maxRequests;
      const record = await this.storage.increment(
        ip,
        chapterRule.windowSeconds * 1_000,
        effectiveLimit,
        chapterRule.blockSeconds * 1_000,
        CHAPTER_THROTTLER_NAME,
      );
      if (record.isBlocked) {
        await this.metricsService.recordChapterBlocked(ip, nowMs);
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil(record.timeToBlockExpire)),
          scope: 'ip',
          message: '翻阅太快啦，休息一下再继续阅读吧',
        };
      }
      await this.metricsService.recordChapterAllowed(ip, record.totalHits, nowMs);
      return { allowed: true };
    }

    await this.metricsService.recordChapterAllowed(ip, 1, nowMs);
    return { allowed: true };
  }

  onApplicationShutdown(): void {
    this.storage.onApplicationShutdown();
  }
}

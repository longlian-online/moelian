import { Injectable, Optional } from '@nestjs/common';

import { RateLimitEvaluatorRegistry } from '#infra/security/rate-limit-evaluator.ts';
import type {
  RateLimitDecision,
  RateLimitEvaluator,
} from '#infra/security/rate-limit-evaluator.ts';
import { RedisRateLimitStorage } from '#infra/security/redis-rate-limit.storage.ts';
import { resolveEffectiveRateLimitRule } from '@moelian/contracts/common';
import type { RateLimitRule } from '@moelian/contracts/common';

import { secondsUntilNextHour } from './rate-limit-bucket.helper.ts';
import { RateLimitConfigService } from './rate-limit-config.service.ts';
import { RateLimitMetricsService } from './rate-limit-metrics.service.ts';
import {
  RATE_LIMIT_GLOBAL_RETRY_MAX_SECONDS,
  RATE_LIMIT_GLOBAL_RETRY_MIN_SECONDS,
} from './rate-limits.constants.ts';

@Injectable()
export class RateLimitEvaluatorService implements RateLimitEvaluator {
  constructor(
    private readonly configService: RateLimitConfigService,
    private readonly metricsService: RateLimitMetricsService,
    private readonly storage: RedisRateLimitStorage,
    @Optional() evaluatorRegistry?: RateLimitEvaluatorRegistry,
  ) {
    evaluatorRegistry?.register(this);
  }

  async evaluate(
    ruleKey: string,
    ip: string,
    inlineRule?: RateLimitRule,
    nowMs: number = Date.now(),
  ): Promise<RateLimitDecision> {
    let rule: RateLimitRule;
    let shouldTrackAllowed = false;

    if (inlineRule) {
      rule = inlineRule;
    } else {
      const { config } = await this.configService.getActiveConfig();
      const resolved = resolveEffectiveRateLimitRule(
        ruleKey,
        config,
        this.configService.catalogByKey,
      );
      rule = resolved.rule;
      const entry = this.configService.catalogByKey.get(ruleKey);
      shouldTrackAllowed =
        Boolean(rule.globalHourlyBudget?.enabled) ||
        Boolean(entry?.featured) ||
        resolved.source === 'override';
    }

    const budget = rule.globalHourlyBudget;
    const currentHourRequests = budget?.enabled
      ? await this.metricsService.getCurrentHourRequests(ruleKey, nowMs)
      : 0;

    if (budget?.enabled && budget.hardLimit !== null && currentHourRequests >= budget.hardLimit) {
      const retryAfterSeconds = Math.max(
        RATE_LIMIT_GLOBAL_RETRY_MIN_SECONDS,
        Math.min(RATE_LIMIT_GLOBAL_RETRY_MAX_SECONDS, secondsUntilNextHour(nowMs)),
      );
      if (!inlineRule) {
        await this.metricsService.recordBlocked(ruleKey, ip, nowMs);
      }
      return {
        allowed: false,
        retryAfterSeconds,
        scope: 'global',
        ruleKey,
        message: '站点当前访问量较高，请稍后再试',
      };
    }

    const isSoftDegraded = Boolean(budget?.enabled && currentHourRequests >= budget.softLimit);
    if (rule.enabled || isSoftDegraded) {
      const effectiveLimit =
        isSoftDegraded && budget
          ? Math.min(rule.perIp.maxRequests, budget.degradedPerIpLimit)
          : rule.perIp.maxRequests;
      const record = await this.storage.increment(
        ip,
        rule.perIp.windowSeconds * 1_000,
        effectiveLimit,
        rule.perIp.blockSeconds * 1_000,
        ruleKey,
        nowMs,
      );
      if (record.isBlocked) {
        if (!inlineRule) {
          await this.metricsService.recordBlocked(ruleKey, ip, nowMs);
        }
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil(record.timeToBlockExpire)),
          scope: 'ip',
          ruleKey,
          message: rule.message,
        };
      }
      if (shouldTrackAllowed) {
        await this.metricsService.recordAllowed(ruleKey, ip, record.totalHits, nowMs);
      }
      return { allowed: true };
    }

    if (shouldTrackAllowed) {
      await this.metricsService.recordAllowed(ruleKey, ip, 1, nowMs);
    }
    return { allowed: true };
  }
}

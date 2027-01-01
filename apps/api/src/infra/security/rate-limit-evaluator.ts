import { Inject, Injectable, Optional } from '@nestjs/common';

import { collectRateLimitCatalog, contract } from '@moelian/contracts';
import { DEFAULT_GLOBAL_RATE_LIMIT_RULE } from '@moelian/contracts/common';
import type { RateLimitRejectScope, RateLimitRule } from '@moelian/contracts/common';

import { RedisRateLimitStorage } from './redis-rate-limit.storage.ts';

const RATE_LIMIT_EVALUATOR = Symbol('RATE_LIMIT_EVALUATOR');

export type RateLimitDecision =
  | { allowed: true }
  | {
      allowed: false;
      retryAfterSeconds: number;
      scope: RateLimitRejectScope;
      ruleKey: string;
      message?: string;
    };

export interface RateLimitEvaluator {
  evaluate(ruleKey: string, ip: string, inlineRule?: RateLimitRule): Promise<RateLimitDecision>;
}

const DEFAULT_RULE_BY_KEY = new Map(
  collectRateLimitCatalog(contract).map((entry) => [entry.ruleKey, entry.defaultRule]),
);

@Injectable()
export class RateLimitEvaluatorRegistry implements RateLimitEvaluator {
  private evaluator: RateLimitEvaluator | null;

  constructor(
    @Optional() private readonly fallbackStorage?: RedisRateLimitStorage,
    @Optional()
    @Inject(RATE_LIMIT_EVALUATOR)
    initialEvaluator?: RateLimitEvaluator,
  ) {
    this.evaluator = initialEvaluator ?? null;
  }

  register(evaluator: RateLimitEvaluator): void {
    this.evaluator = evaluator;
  }

  async evaluate(
    ruleKey: string,
    ip: string,
    inlineRule?: RateLimitRule,
  ): Promise<RateLimitDecision> {
    if (this.evaluator) {
      return this.evaluator.evaluate(ruleKey, ip, inlineRule);
    }

    if (!this.fallbackStorage) {
      return { allowed: true };
    }

    // 仅加载 SecurityModule 的轻量测试环境降级直连单例存储执行契约默认/内联规则。
    const rule = inlineRule ?? DEFAULT_RULE_BY_KEY.get(ruleKey) ?? DEFAULT_GLOBAL_RATE_LIMIT_RULE;
    if (!rule.enabled) {
      return { allowed: true };
    }

    const record = await this.fallbackStorage.increment(
      ip,
      rule.perIp.windowSeconds * 1_000,
      rule.perIp.maxRequests,
      rule.perIp.blockSeconds * 1_000,
      ruleKey,
    );
    if (record.isBlocked) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(record.timeToBlockExpire)),
        scope: 'ip',
        ruleKey,
        message: rule.message,
      };
    }

    return { allowed: true };
  }
}

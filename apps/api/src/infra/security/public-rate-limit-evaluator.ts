import { Inject, Injectable, Optional } from '@nestjs/common';

import type { PublicRateLimitScope } from '@moelian/contracts/common';

const PUBLIC_RATE_LIMIT_EVALUATOR = Symbol('PUBLIC_RATE_LIMIT_EVALUATOR');

type PublicRateLimitRejectScope = 'ip' | 'global';

export type PublicRateLimitDecision =
  | { allowed: true }
  | {
      allowed: false;
      retryAfterSeconds: number;
      scope: PublicRateLimitRejectScope;
      message?: string;
    };

export interface PublicRateLimitEvaluator {
  evaluate(scope: PublicRateLimitScope, ip: string): Promise<PublicRateLimitDecision>;
}

@Injectable()
export class PublicRateLimitEvaluatorRegistry implements PublicRateLimitEvaluator {
  private evaluator: PublicRateLimitEvaluator | null;

  constructor(
    @Optional()
    @Inject(PUBLIC_RATE_LIMIT_EVALUATOR)
    initialEvaluator?: PublicRateLimitEvaluator,
  ) {
    this.evaluator = initialEvaluator ?? null;
  }

  register(evaluator: PublicRateLimitEvaluator): void {
    this.evaluator = evaluator;
  }

  async evaluate(scope: PublicRateLimitScope, ip: string): Promise<PublicRateLimitDecision> {
    if (!this.evaluator) {
      return { allowed: true };
    }
    return this.evaluator.evaluate(scope, ip);
  }
}

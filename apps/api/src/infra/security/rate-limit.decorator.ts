import { SetMetadata } from '@nestjs/common';

export const SKIP_RATE_LIMIT_KEY = 'moelian:skipRateLimit';
export const RATE_LIMIT_INLINE_KEY = 'moelian:rateLimitInline';

export interface InlineRateLimitSpec {
  key?: string;
  windowSeconds: number;
  maxRequests: number;
  blockSeconds?: number;
  message?: string;
}

export const SkipRateLimit = () => SetMetadata(SKIP_RATE_LIMIT_KEY, true);

export const RateLimit = (spec: InlineRateLimitSpec) => SetMetadata(RATE_LIMIT_INLINE_KEY, spec);

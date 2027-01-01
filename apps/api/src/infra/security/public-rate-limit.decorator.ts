import { SetMetadata } from '@nestjs/common';

import type { PublicRateLimitScope } from '@moelian/contracts/common';

export const PUBLIC_RATE_LIMIT_SCOPE_KEY = 'moelian:publicRateLimitScope';

export const PublicRateLimit = (scope: PublicRateLimitScope) =>
  SetMetadata(PUBLIC_RATE_LIMIT_SCOPE_KEY, scope);

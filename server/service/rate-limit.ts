import {
  findRateLimitOverride,
  listRateLimitOverrides,
  saveRateLimitOverride,
} from '#server/repository/rate-limit';
import { PARAMS_ERROR } from '#server/types/business_exception';
import {
  FEEDBACK_RATE_LIMIT_MAX_REQUESTS,
  FEEDBACK_RATE_LIMIT_WINDOW_SECONDS,
} from '#shared/constants/feedback';
import type { RateLimitPolicyItem, RateLimitSettings } from '#shared/dto/rate-limit';
import type { Prisma } from '~~/generated/prisma/client';

const INTEGER_PATTERN = /^\d+$/;

export const positiveRateLimitValue = (value: unknown, fallback: number) => {
  const number =
    typeof value === 'number' || (typeof value === 'string' && INTEGER_PATTERN.test(value.trim()))
      ? Number(value)
      : NaN;
  return Number.isInteger(number) && number > 0 && number <= 2_147_483_647 ? number : fallback;
};

type Config = ReturnType<typeof useRuntimeConfig>;

interface RateLimitPolicy {
  label: string;
  method: string;
  path: string;
  defaults: (config: Config) => RateLimitSettings;
}

const policies = {
  feedback: {
    label: '提交意见反馈',
    method: 'POST',
    path: '/api/web/feedback',
    defaults: (config) => ({
      windowSeconds: positiveRateLimitValue(
        config.feedback.rateLimit.windowSeconds,
        FEEDBACK_RATE_LIMIT_WINDOW_SECONDS,
      ),
      maxRequests: positiveRateLimitValue(
        config.feedback.rateLimit.maxRequests,
        FEEDBACK_RATE_LIMIT_MAX_REQUESTS,
      ),
    }),
  },
} satisfies Record<string, RateLimitPolicy>;

export type RateLimitScope = keyof typeof policies;

export const getRateLimitSettings = async (
  scope: RateLimitScope,
  config: Config,
  tx?: Prisma.TransactionClient,
) => (await findRateLimitOverride(scope, tx)) ?? policies[scope].defaults(config);

export const listRateLimitPolicies = async (
  config: Config,
): Promise<Array<RateLimitPolicyItem>> => {
  const overrides = new Map(await listRateLimitOverrides());
  return Object.entries(policies).map(([scope, { label, method, path, defaults }]) => {
    const defaultSettings = defaults(config);
    const override = overrides.get(scope);
    return {
      scope,
      label,
      method,
      path,
      defaults: defaultSettings,
      effective: override ?? defaultSettings,
      customized: override !== undefined,
    };
  });
};

export const updateRateLimitPolicy = async (scope: string, settings: RateLimitSettings | null) => {
  if (!Object.hasOwn(policies, scope)) throw new PARAMS_ERROR();
  await saveRateLimitOverride(scope, settings);
};

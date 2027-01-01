import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
import { createPageSearchSchema } from '@/lib/search-params';
import {
  DEFAULT_RATE_LIMIT_METRICS_RULE_KEY,
  RateLimitMetricsRangeSchema,
} from '@moelian/contracts/admin';
import type { RateLimitMetricsRange } from '@moelian/contracts/admin';
import { RATE_LIMIT_DOMAINS, RateLimitRuleKeySchema } from '@moelian/contracts/common';

export const RATE_LIMIT_VERSIONS_PAGE_SIZE = 15;

const RATE_LIMIT_TABS = ['config', 'metrics', 'versions'] as const;
const RateLimitTabSchema = z.enum(RATE_LIMIT_TABS);
export type RateLimitTab = z.infer<typeof RateLimitTabSchema>;

const RATE_LIMIT_DOMAIN_FILTERS = ['all', ...RATE_LIMIT_DOMAINS] as const;
const RateLimitDomainFilterSchema = z.enum(RATE_LIMIT_DOMAIN_FILTERS);
export type RateLimitDomainFilter = z.infer<typeof RateLimitDomainFilterSchema>;

export const isRateLimitTab = (value: unknown): value is RateLimitTab =>
  RateLimitTabSchema.safeParse(value).success;

export const isRateLimitDomainFilter = (value: unknown): value is RateLimitDomainFilter =>
  RateLimitDomainFilterSchema.safeParse(value).success;

export const RATE_LIMIT_SEARCH_DEFAULTS: {
  readonly tab: RateLimitTab;
  readonly page: number;
  readonly ruleKey: string;
  readonly metricsRange: RateLimitMetricsRange;
  readonly domain: RateLimitDomainFilter;
  readonly q: string;
  readonly budgetOnly: boolean;
  readonly overrideOnly: boolean;
} = {
  tab: 'config',
  page: 1,
  ruleKey: DEFAULT_RATE_LIMIT_METRICS_RULE_KEY,
  metricsRange: '24h',
  domain: 'all',
  q: '',
  budgetOnly: false,
  overrideOnly: false,
};

const createRateLimitSearchSchema = () =>
  z.object({
    tab: RateLimitTabSchema.default(RATE_LIMIT_SEARCH_DEFAULTS.tab).catch(
      RATE_LIMIT_SEARCH_DEFAULTS.tab,
    ),
    page: createPageSearchSchema(),
    ruleKey: RateLimitRuleKeySchema.default(RATE_LIMIT_SEARCH_DEFAULTS.ruleKey).catch(
      RATE_LIMIT_SEARCH_DEFAULTS.ruleKey,
    ),
    metricsRange: RateLimitMetricsRangeSchema.default(
      RATE_LIMIT_SEARCH_DEFAULTS.metricsRange,
    ).catch(RATE_LIMIT_SEARCH_DEFAULTS.metricsRange),
    domain: RateLimitDomainFilterSchema.default(RATE_LIMIT_SEARCH_DEFAULTS.domain).catch(
      RATE_LIMIT_SEARCH_DEFAULTS.domain,
    ),
    q: z.string().max(64).default(RATE_LIMIT_SEARCH_DEFAULTS.q).catch(RATE_LIMIT_SEARCH_DEFAULTS.q),
    budgetOnly: z
      .boolean()
      .default(RATE_LIMIT_SEARCH_DEFAULTS.budgetOnly)
      .catch(RATE_LIMIT_SEARCH_DEFAULTS.budgetOnly),
    overrideOnly: z
      .boolean()
      .default(RATE_LIMIT_SEARCH_DEFAULTS.overrideOnly)
      .catch(RATE_LIMIT_SEARCH_DEFAULTS.overrideOnly),
  });

export const RateLimitSearchSchema = createRateLimitSearchSchema();

export type RateLimitSearch = z.infer<typeof RateLimitSearchSchema>;
export type RateLimitSearchInput = z.input<typeof RateLimitSearchSchema>;

export const buildRateLimitConfigQueryOptions = () =>
  orpc.admin.rateLimits.getConfig.queryOptions();

export const buildRateLimitVersionsQueryOptions = (page: number) =>
  orpc.admin.rateLimits.listVersions.queryOptions({
    input: {
      query: {
        page,
        limit: RATE_LIMIT_VERSIONS_PAGE_SIZE,
      },
    },
  });

export const buildRateLimitMetricsQueryOptions = (ruleKey: string, range: RateLimitMetricsRange) =>
  orpc.admin.rateLimits.getMetrics.queryOptions({
    input: {
      query: {
        ruleKey,
        range,
      },
    },
  });

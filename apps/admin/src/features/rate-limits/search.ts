import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
import { createPageSearchSchema } from '@/lib/search-params';
import { RateLimitMetricsRangeSchema } from '@moelian/contracts/admin';
import type { RateLimitMetricsRange } from '@moelian/contracts/admin';

export const RATE_LIMIT_VERSIONS_PAGE_SIZE = 15;

const RATE_LIMIT_TABS = ['config', 'metrics', 'versions'] as const;
const RateLimitTabSchema = z.enum(RATE_LIMIT_TABS);
export type RateLimitTab = z.infer<typeof RateLimitTabSchema>;

export const isRateLimitTab = (value: unknown): value is RateLimitTab =>
  RateLimitTabSchema.safeParse(value).success;

export const RATE_LIMIT_SEARCH_DEFAULTS: {
  readonly tab: RateLimitTab;
  readonly page: number;
  readonly metricsRange: RateLimitMetricsRange;
} = {
  tab: 'config',
  page: 1,
  metricsRange: '24h',
};

const createRateLimitSearchSchema = () =>
  z.object({
    tab: RateLimitTabSchema.default(RATE_LIMIT_SEARCH_DEFAULTS.tab).catch(
      RATE_LIMIT_SEARCH_DEFAULTS.tab,
    ),
    page: createPageSearchSchema(),
    metricsRange: RateLimitMetricsRangeSchema.default(
      RATE_LIMIT_SEARCH_DEFAULTS.metricsRange,
    ).catch(RATE_LIMIT_SEARCH_DEFAULTS.metricsRange),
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

export const buildRateLimitMetricsQueryOptions = (range: RateLimitMetricsRange) =>
  orpc.admin.rateLimits.getMetrics.queryOptions({
    input: {
      query: {
        range,
      },
    },
  });

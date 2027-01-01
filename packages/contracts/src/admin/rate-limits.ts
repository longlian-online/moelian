import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  createPaginatedSchema,
  createPaginationQuerySchema,
  DynamicRateLimitConfigSchema,
  IsoDateTimeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  RateLimitBudgetStateSchema,
  RateLimitCatalogEntrySchema,
  RateLimitRuleKeySchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const RATE_LIMIT_CONFIG_NOTE_MAX_LENGTH = 200;

export const RATE_LIMIT_METRICS_RANGES = ['24h', '7d'] as const;
export const RateLimitMetricsRangeSchema = z.enum(RATE_LIMIT_METRICS_RANGES);
export type RateLimitMetricsRange = z.infer<typeof RateLimitMetricsRangeSchema>;

export const DEFAULT_RATE_LIMIT_METRICS_RULE_KEY = 'public.chapters.getContent' as const;

export const AdminRateLimitLiveBudgetSchema = z.object({
  ruleKey: RateLimitRuleKeySchema,
  label: z.string(),
  unit: z.string(),
  currentHourRequests: z.number().int().nonnegative(),
  softLimit: z.number().int().positive(),
  degradedPerIpLimit: z.number().int().positive(),
  hardLimit: z.number().int().positive().nullable(),
  budgetState: RateLimitBudgetStateSchema,
  blocked24h: z.number().int().nonnegative(),
});
export type AdminRateLimitLiveBudget = z.infer<typeof AdminRateLimitLiveBudgetSchema>;

export const AdminRateLimitConfigStateSchema = z.object({
  activeVersion: PositiveIntIdSchema.nullable(),
  config: DynamicRateLimitConfigSchema,
  catalog: z.array(RateLimitCatalogEntrySchema),
  liveBudgets: z.array(AdminRateLimitLiveBudgetSchema),
  note: z.string(),
  operatorNickname: z.string().nullable(),
  updatedAt: IsoDateTimeSchema.nullable(),
});
export type AdminRateLimitConfigState = z.infer<typeof AdminRateLimitConfigStateSchema>;

export const AdminRateLimitConfigUpdateBodySchema = z.strictObject({
  config: DynamicRateLimitConfigSchema,
  expectedVersion: PositiveIntIdSchema.nullable().optional(),
  note: z
    .string()
    .trim()
    .max(RATE_LIMIT_CONFIG_NOTE_MAX_LENGTH, `发布备注最多 ${RATE_LIMIT_CONFIG_NOTE_MAX_LENGTH} 字`)
    .optional(),
});
export type AdminRateLimitConfigUpdateBody = z.infer<typeof AdminRateLimitConfigUpdateBodySchema>;

export const AdminRateLimitVersionsQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 20,
  maxLimit: 50,
});
export type AdminRateLimitVersionsQuery = z.infer<typeof AdminRateLimitVersionsQuerySchema>;

export const AdminRateLimitVersionParamsSchema = z.object({
  version: PositiveIntIdParamSchema,
});
export type AdminRateLimitVersionParams = z.infer<typeof AdminRateLimitVersionParamsSchema>;

export const AdminRateLimitVersionItemSchema = z.object({
  version: PositiveIntIdSchema,
  isActive: z.boolean(),
  config: DynamicRateLimitConfigSchema,
  changedKeys: z.array(z.string()),
  summary: z.string(),
  note: z.string(),
  operatorNickname: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
});
export type AdminRateLimitVersionItem = z.infer<typeof AdminRateLimitVersionItemSchema>;

export const AdminRateLimitVersionsOutputSchema = createPaginatedSchema(
  AdminRateLimitVersionItemSchema,
);
export type AdminRateLimitVersionsOutput = z.infer<typeof AdminRateLimitVersionsOutputSchema>;

export const AdminRateLimitMetricsQuerySchema = z.object({
  ruleKey: RateLimitRuleKeySchema.default(DEFAULT_RATE_LIMIT_METRICS_RULE_KEY),
  range: RateLimitMetricsRangeSchema.default('24h'),
});
export type AdminRateLimitMetricsQuery = z.infer<typeof AdminRateLimitMetricsQuerySchema>;

export const AdminRateLimitMetricsSummarySchema = z.object({
  currentHourRequests: z.number().int().nonnegative(),
  hourlySoftLimit: z.number().int().positive().nullable(),
  hourlyHardLimit: z.number().int().positive().nullable(),
  budgetState: RateLimitBudgetStateSchema,
  blocked24h: z.number().int().nonnegative(),
  blockedUniqueIps24h: z.number().int().nonnegative(),
  totalRequests24h: z.number().int().nonnegative(),
  peak7dHour: z.number().int().nonnegative(),
  p957dHour: z.number().int().nonnegative(),
  eveningAvg7dHour: z.number().int().nonnegative(),
  blockRate7d: z.number().nullable(),
});
export type AdminRateLimitMetricsSummary = z.infer<typeof AdminRateLimitMetricsSummarySchema>;

export const AdminRateLimitTrendPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  requests: z.number().int().nonnegative(),
  blockedRequests: z.number().int().nonnegative(),
  peakHourRequests: z.number().int().nonnegative(),
});
export type AdminRateLimitTrendPoint = z.infer<typeof AdminRateLimitTrendPointSchema>;

export const AdminRateLimitVersionMarkerSchema = z.object({
  version: PositiveIntIdSchema,
  bucket: z.string(),
  createdAt: IsoDateTimeSchema,
  summary: z.string(),
  note: z.string(),
});
export type AdminRateLimitVersionMarker = z.infer<typeof AdminRateLimitVersionMarkerSchema>;

export const AdminRateLimitTopBlockedIpSchema = z.object({
  ip: z.string(),
  count: z.number().int().nonnegative(),
  lastHitAt: IsoDateTimeSchema.nullable(),
});
export type AdminRateLimitTopBlockedIp = z.infer<typeof AdminRateLimitTopBlockedIpSchema>;

export const AdminRateLimitTopActiveIpSchema = z.object({
  ip: z.string(),
  count: z.number().int().nonnegative(),
  peakPerMin: z.number().int().nonnegative(),
  blockedCount: z.number().int().nonnegative(),
});
export type AdminRateLimitTopActiveIp = z.infer<typeof AdminRateLimitTopActiveIpSchema>;

export const AdminRateLimitMetricsOutputSchema = z.object({
  ruleKey: RateLimitRuleKeySchema,
  ruleLabel: z.string(),
  unit: z.string(),
  range: RateLimitMetricsRangeSchema,
  generatedAt: IsoDateTimeSchema,
  collectedHours: z.number().int().nonnegative(),
  summary: AdminRateLimitMetricsSummarySchema,
  trend: z.array(AdminRateLimitTrendPointSchema),
  versionMarkers: z.array(AdminRateLimitVersionMarkerSchema),
  topBlockedIps: z.array(AdminRateLimitTopBlockedIpSchema),
  topActiveIps: z.array(AdminRateLimitTopActiveIpSchema),
});
export type AdminRateLimitMetricsOutput = z.infer<typeof AdminRateLimitMetricsOutputSchema>;

const getConfig = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/rate-limits/config',
      inputStructure: 'detailed',
      summary: '查询当前生效的访问防护限流策略目录、覆写配置与实时水位',
      tags: ['Admin / RateLimits'],
    }),
  )
  .output(AdminRateLimitConfigStateSchema);

const updateConfig = adminBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/admin/rate-limits/config',
      inputStructure: 'detailed',
      summary: '发布新版访问防护限流策略表并立即刷新线上缓存',
      tags: ['Admin / RateLimits'],
    }),
    bodyLimit({ maxBytes: 64 * 1024 }),
  )
  .errors({
    CONFIG_VERSION_CONFLICT: DOMAIN_ERRORS.CONFIG_VERSION_CONFLICT,
  })
  .input(
    z.object({
      body: AdminRateLimitConfigUpdateBodySchema,
    }),
  )
  .output(AdminRateLimitConfigStateSchema);

const listVersions = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/rate-limits/versions',
      inputStructure: 'detailed',
      summary: '分页查询访问防护限流配置版本历史快照',
      tags: ['Admin / RateLimits'],
    }),
  )
  .input(
    z.object({
      query: AdminRateLimitVersionsQuerySchema,
    }),
  )
  .output(AdminRateLimitVersionsOutputSchema);

const rollbackVersion = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/rate-limits/versions/{version}/rollback',
      inputStructure: 'detailed',
      summary: '一键回滚至指定版本的访问防护限流配置',
      tags: ['Admin / RateLimits'],
    }),
  )
  .errors({
    CONFIG_VERSION_CONFLICT: DOMAIN_ERRORS.CONFIG_VERSION_CONFLICT,
  })
  .input(
    z.object({
      params: AdminRateLimitVersionParamsSchema,
    }),
  )
  .output(AdminRateLimitConfigStateSchema);

const getMetrics = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/rate-limits/metrics',
      inputStructure: 'detailed',
      summary: '按策略键查询访问防护实时水位、小时级趋势及高频来源 IP',
      tags: ['Admin / RateLimits'],
    }),
  )
  .input(
    z.object({
      query: AdminRateLimitMetricsQuerySchema,
    }),
  )
  .output(AdminRateLimitMetricsOutputSchema);

export const adminRateLimitsContract = {
  getConfig,
  updateConfig,
  listVersions,
  rollbackVersion,
  getMetrics,
};

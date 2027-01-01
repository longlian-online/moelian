import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  PublicRateLimitBudgetStateSchema,
  PublicRateLimitConfigSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const RATE_LIMIT_CONFIG_NOTE_MAX_LENGTH = 200;

export const RATE_LIMIT_METRICS_RANGES = ['24h', '7d'] as const;
export const RateLimitMetricsRangeSchema = z.enum(RATE_LIMIT_METRICS_RANGES);
export type RateLimitMetricsRange = z.infer<typeof RateLimitMetricsRangeSchema>;

export const AdminRateLimitConfigStateSchema = z.object({
  activeVersion: PositiveIntIdSchema.nullable(),
  config: PublicRateLimitConfigSchema,
  note: z.string(),
  operatorNickname: z.string().nullable(),
  updatedAt: IsoDateTimeSchema.nullable(),
});
export type AdminRateLimitConfigState = z.infer<typeof AdminRateLimitConfigStateSchema>;

export const AdminRateLimitConfigUpdateBodySchema = z.strictObject({
  config: PublicRateLimitConfigSchema,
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
  config: PublicRateLimitConfigSchema,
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
  range: RateLimitMetricsRangeSchema.default('24h'),
});
export type AdminRateLimitMetricsQuery = z.infer<typeof AdminRateLimitMetricsQuerySchema>;

export const AdminRateLimitMetricsSummarySchema = z.object({
  currentHourRequests: z.number().int().nonnegative(),
  hourlySoftLimit: z.number().int().positive(),
  hourlyHardLimit: z.number().int().positive().nullable(),
  budgetState: PublicRateLimitBudgetStateSchema,
  blocked24h: z.number().int().nonnegative(),
  blockedUniqueIps24h: z.number().int().nonnegative(),
  totalChapterRequests24h: z.number().int().nonnegative(),
  workDetailBlocked24h: z.number().int().nonnegative(),
  peak7dHour: z.number().int().nonnegative(),
  p957dHour: z.number().int().nonnegative(),
  eveningAvg7dHour: z.number().int().nonnegative(),
  blockRate7d: z.number().nullable(),
});
export type AdminRateLimitMetricsSummary = z.infer<typeof AdminRateLimitMetricsSummarySchema>;

export const AdminRateLimitTrendPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  chapterRequests: z.number().int().nonnegative(),
  blockedChapterRequests: z.number().int().nonnegative(),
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

export const AdminRateLimitTopChapterIpSchema = z.object({
  ip: z.string(),
  count: z.number().int().nonnegative(),
  peakPerMin: z.number().int().nonnegative(),
  blockedCount: z.number().int().nonnegative(),
});
export type AdminRateLimitTopChapterIp = z.infer<typeof AdminRateLimitTopChapterIpSchema>;

export const AdminRateLimitMetricsOutputSchema = z.object({
  range: RateLimitMetricsRangeSchema,
  generatedAt: IsoDateTimeSchema,
  collectedHours: z.number().int().nonnegative(),
  summary: AdminRateLimitMetricsSummarySchema,
  trend: z.array(AdminRateLimitTrendPointSchema),
  versionMarkers: z.array(AdminRateLimitVersionMarkerSchema),
  topBlockedIps: z.array(AdminRateLimitTopBlockedIpSchema),
  topChapterIps: z.array(AdminRateLimitTopChapterIpSchema),
});
export type AdminRateLimitMetricsOutput = z.infer<typeof AdminRateLimitMetricsOutputSchema>;

const getConfig = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/rate-limits/config',
      inputStructure: 'detailed',
      summary: '查询当前生效的访问防护限流配置与版本状态',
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
      summary: '发布新版访问防护限流配置并立即刷新线上缓存',
      tags: ['Admin / RateLimits'],
    }),
    bodyLimit({ maxBytes: 16 * 1024 }),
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
      summary: '查询访问防护实时水位、小时级请求与拦截趋势及高频来源 IP',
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

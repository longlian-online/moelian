import { z } from 'zod';

export const PUBLIC_RATE_LIMIT_SCOPES = ['chapter', 'workDetail'] as const;
export const PublicRateLimitScopeSchema = z.enum(PUBLIC_RATE_LIMIT_SCOPES);
export type PublicRateLimitScope = z.infer<typeof PublicRateLimitScopeSchema>;

export const PUBLIC_RATE_LIMIT_BUDGET_STATES = [
  'normal',
  'degraded',
  'hard_blocked',
  'disabled',
] as const;
export const PublicRateLimitBudgetStateSchema = z.enum(PUBLIC_RATE_LIMIT_BUDGET_STATES);
export type PublicRateLimitBudgetState = z.infer<typeof PublicRateLimitBudgetStateSchema>;

export const PUBLIC_RATE_LIMIT_CONFIG_BOUNDS = {
  chapterWindowSeconds: { min: 10, max: 300 },
  chapterMaxRequests: { min: 3, max: 300 },
  chapterBlockSeconds: { min: 0, max: 600 },
  workDetailWindowSeconds: { min: 10, max: 300 },
  workDetailMaxRequests: { min: 10, max: 600 },
  globalHourlySoftLimit: { min: 500, max: 100_000 },
  globalDegradedPerIpLimit: { min: 2, max: 60 },
  globalHourlyHardLimit: { min: 1000, max: 200_000 },
} as const;

export const ChapterPerIpRateLimitConfigSchema = z.strictObject({
  enabled: z.boolean(),
  windowSeconds: z
    .number()
    .int('统计时间窗必须为整数')
    .min(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterWindowSeconds.min, '统计时间窗最少 10 秒')
    .max(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterWindowSeconds.max, '统计时间窗最多 300 秒'),
  maxRequests: z
    .number()
    .int('窗口话数上限必须为整数')
    .min(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterMaxRequests.min, '窗口话数上限最少 3 话')
    .max(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterMaxRequests.max, '窗口话数上限最多 300 话'),
  blockSeconds: z
    .number()
    .int('超限冷却时长必须为整数')
    .min(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterBlockSeconds.min, '冷却时长不能小于 0 秒')
    .max(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterBlockSeconds.max, '冷却时长最多 600 秒'),
});
export type ChapterPerIpRateLimitConfig = z.infer<typeof ChapterPerIpRateLimitConfigSchema>;

export const WorkDetailPerIpRateLimitConfigSchema = z.strictObject({
  enabled: z.boolean(),
  windowSeconds: z
    .number()
    .int('统计时间窗必须为整数')
    .min(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailWindowSeconds.min, '统计时间窗最少 10 秒')
    .max(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailWindowSeconds.max, '统计时间窗最多 300 秒'),
  maxRequests: z
    .number()
    .int('窗口请求上限必须为整数')
    .min(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailMaxRequests.min, '窗口请求上限最少 10 次')
    .max(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.workDetailMaxRequests.max, '窗口请求上限最多 600 次'),
});
export type WorkDetailPerIpRateLimitConfig = z.infer<typeof WorkDetailPerIpRateLimitConfigSchema>;

export const ChapterGlobalBudgetConfigSchema = z.strictObject({
  enabled: z.boolean(),
  hourlySoftLimit: z
    .number()
    .int('小时软降级红线必须为整数')
    .min(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalHourlySoftLimit.min, '小时软降级红线最少 500 话')
    .max(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalHourlySoftLimit.max, '小时软降级红线最多 100000 话'),
  degradedPerIpLimit: z
    .number()
    .int('降级单 IP 上限必须为整数')
    .min(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalDegradedPerIpLimit.min, '降级单 IP 上限最少 2 话')
    .max(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalDegradedPerIpLimit.max, '降级单 IP 上限最多 60 话'),
  hourlyHardLimit: z
    .number()
    .int('小时硬熔断顶必须为整数')
    .min(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalHourlyHardLimit.min, '小时硬熔断顶最少 1000 话')
    .max(PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.globalHourlyHardLimit.max, '小时硬熔断顶最多 200000 话')
    .nullable(),
});
export type ChapterGlobalBudgetConfig = z.infer<typeof ChapterGlobalBudgetConfigSchema>;

export const PublicRateLimitConfigSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    chapterPerIp: ChapterPerIpRateLimitConfigSchema,
    workDetailPerIp: WorkDetailPerIpRateLimitConfigSchema,
    chapterGlobalBudget: ChapterGlobalBudgetConfigSchema,
  })
  .superRefine((value, ctx) => {
    if (value.chapterGlobalBudget.degradedPerIpLimit > value.chapterPerIp.maxRequests) {
      ctx.addIssue({
        code: 'custom',
        message: '降级单 IP 上限不能高于正常单 IP 章节话数上限',
        path: ['chapterGlobalBudget', 'degradedPerIpLimit'],
      });
    }
    if (
      value.chapterGlobalBudget.hourlyHardLimit !== null &&
      value.chapterGlobalBudget.hourlyHardLimit < value.chapterGlobalBudget.hourlySoftLimit
    ) {
      ctx.addIssue({
        code: 'custom',
        message: '小时硬熔断顶必须大于或等于小时软降级红线',
        path: ['chapterGlobalBudget', 'hourlyHardLimit'],
      });
    }
  });
export type PublicRateLimitConfig = z.infer<typeof PublicRateLimitConfigSchema>;

export const DEFAULT_PUBLIC_RATE_LIMIT_CONFIG: PublicRateLimitConfig = {
  schemaVersion: 1,
  chapterPerIp: {
    enabled: true,
    windowSeconds: 60,
    maxRequests: 10,
    blockSeconds: 60,
  },
  workDetailPerIp: {
    enabled: true,
    windowSeconds: 60,
    maxRequests: 60,
  },
  chapterGlobalBudget: {
    enabled: true,
    hourlySoftLimit: 3000,
    degradedPerIpLimit: 4,
    hourlyHardLimit: 5000,
  },
};

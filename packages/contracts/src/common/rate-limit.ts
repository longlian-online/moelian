import { z } from 'zod';

export const GLOBAL_DEFAULT_RULE_KEY = 'global.default' as const;

export const RATE_LIMIT_DOMAINS = ['system', 'public', 'user', 'auth'] as const;
export const RateLimitDomainSchema = z.enum(RATE_LIMIT_DOMAINS);
export type RateLimitDomain = z.infer<typeof RateLimitDomainSchema>;

export const RATE_LIMIT_BUDGET_STATES = ['normal', 'degraded', 'hard_blocked', 'disabled'] as const;
export const RateLimitBudgetStateSchema = z.enum(RATE_LIMIT_BUDGET_STATES);
export type RateLimitBudgetState = z.infer<typeof RateLimitBudgetStateSchema>;

export const RATE_LIMIT_REJECT_SCOPES = ['ip', 'global'] as const;
export const RateLimitRejectScopeSchema = z.enum(RATE_LIMIT_REJECT_SCOPES);
export type RateLimitRejectScope = z.infer<typeof RateLimitRejectScopeSchema>;

export const RATE_LIMIT_RULE_SOURCES = ['override', 'contract_default', 'global_default'] as const;
export const RateLimitRuleSourceSchema = z.enum(RATE_LIMIT_RULE_SOURCES);
export type RateLimitRuleSource = z.infer<typeof RateLimitRuleSourceSchema>;

export const RATE_LIMIT_RULE_KEY_PATTERN = /^[a-z][\w.-]{0,63}$/;
export const RateLimitRuleKeySchema = z
  .string()
  .min(1, '策略键不能为空')
  .max(64, '策略键最多 64 个字符')
  .regex(RATE_LIMIT_RULE_KEY_PATTERN, '策略键格式无效');

export const RATE_LIMIT_RULE_BOUNDS = {
  windowSeconds: { min: 10, max: 3600 },
  maxRequests: { min: 1, max: 1000 },
  blockSeconds: { min: 0, max: 3600 },
  budgetSoftLimit: { min: 50, max: 200_000 },
  budgetDegradedPerIpLimit: { min: 1, max: 300 },
  budgetHardLimit: { min: 100, max: 500_000 },
  messageMaxLength: 80,
} as const;

export const DEFAULT_RATE_LIMIT_MESSAGE = '请求过于频繁，请稍后再试';

export const PerIpRateLimitSchema = z.strictObject({
  windowSeconds: z
    .number()
    .int('统计时间窗必须为整数')
    .min(RATE_LIMIT_RULE_BOUNDS.windowSeconds.min, '统计时间窗最少 10 秒')
    .max(RATE_LIMIT_RULE_BOUNDS.windowSeconds.max, '统计时间窗最多 3600 秒'),
  maxRequests: z
    .number()
    .int('窗口请求上限必须为整数')
    .min(RATE_LIMIT_RULE_BOUNDS.maxRequests.min, '窗口请求上限最少 1 次')
    .max(RATE_LIMIT_RULE_BOUNDS.maxRequests.max, '窗口请求上限最多 1000 次'),
  blockSeconds: z
    .number()
    .int('超限冷却时长必须为整数')
    .min(RATE_LIMIT_RULE_BOUNDS.blockSeconds.min, '冷却时长不能小于 0 秒')
    .max(RATE_LIMIT_RULE_BOUNDS.blockSeconds.max, '冷却时长最多 3600 秒'),
});
export type PerIpRateLimit = z.infer<typeof PerIpRateLimitSchema>;

export const GlobalHourlyBudgetSchema = z.strictObject({
  enabled: z.boolean(),
  softLimit: z
    .number()
    .int('小时软降级红线必须为整数')
    .min(RATE_LIMIT_RULE_BOUNDS.budgetSoftLimit.min, '小时软降级红线最少 50')
    .max(RATE_LIMIT_RULE_BOUNDS.budgetSoftLimit.max, '小时软降级红线最多 200000'),
  degradedPerIpLimit: z
    .number()
    .int('降级单 IP 上限必须为整数')
    .min(RATE_LIMIT_RULE_BOUNDS.budgetDegradedPerIpLimit.min, '降级单 IP 上限最少 1')
    .max(RATE_LIMIT_RULE_BOUNDS.budgetDegradedPerIpLimit.max, '降级单 IP 上限最多 300'),
  hardLimit: z
    .number()
    .int('小时硬熔断顶必须为整数')
    .min(RATE_LIMIT_RULE_BOUNDS.budgetHardLimit.min, '小时硬熔断顶最少 100')
    .max(RATE_LIMIT_RULE_BOUNDS.budgetHardLimit.max, '小时硬熔断顶最多 500000')
    .nullable(),
});
export type GlobalHourlyBudget = z.infer<typeof GlobalHourlyBudgetSchema>;

export const RateLimitRuleSchema = z
  .strictObject({
    enabled: z.boolean(),
    perIp: PerIpRateLimitSchema,
    globalHourlyBudget: GlobalHourlyBudgetSchema.nullable(),
    message: z
      .string()
      .trim()
      .min(1, '自定义提示不能为空白')
      .max(RATE_LIMIT_RULE_BOUNDS.messageMaxLength, '自定义提示最多 80 字')
      .optional(),
  })
  .superRefine((rule, ctx) => {
    const budget = rule.globalHourlyBudget;
    if (!budget?.enabled) return;

    if (budget.degradedPerIpLimit > rule.perIp.maxRequests) {
      ctx.addIssue({
        code: 'custom',
        message: '降级单 IP 上限不能高于正常单 IP 窗口上限',
        path: ['globalHourlyBudget', 'degradedPerIpLimit'],
      });
    }
    if (budget.hardLimit !== null && budget.hardLimit < budget.softLimit) {
      ctx.addIssue({
        code: 'custom',
        message: '小时硬熔断顶必须大于或等于软降级红线',
        path: ['globalHourlyBudget', 'hardLimit'],
      });
    }
  });
export type RateLimitRule = z.infer<typeof RateLimitRuleSchema>;

export const DynamicRateLimitConfigSchema = z.strictObject({
  schemaVersion: z.literal(1),
  overrides: z.record(RateLimitRuleKeySchema, RateLimitRuleSchema),
});
export type DynamicRateLimitConfig = z.infer<typeof DynamicRateLimitConfigSchema>;

export const DEFAULT_GLOBAL_RATE_LIMIT_RULE: RateLimitRule = {
  enabled: true,
  perIp: {
    windowSeconds: 60,
    maxRequests: 300,
    blockSeconds: 0,
  },
  globalHourlyBudget: null,
};

export const DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG: DynamicRateLimitConfig = {
  schemaVersion: 1,
  overrides: {},
};

export const RateLimitCatalogRouteSchema = z.object({
  method: z.string(),
  path: z.string(),
  summary: z.string(),
});
export type RateLimitCatalogRoute = z.infer<typeof RateLimitCatalogRouteSchema>;

export const RateLimitCatalogEntrySchema = z.object({
  ruleKey: RateLimitRuleKeySchema,
  domain: RateLimitDomainSchema,
  label: z.string(),
  unit: z.string(),
  featured: z.boolean(),
  hasExplicitDefault: z.boolean(),
  routes: z.array(RateLimitCatalogRouteSchema),
  defaultRule: RateLimitRuleSchema,
});
export type RateLimitCatalogEntry = z.infer<typeof RateLimitCatalogEntrySchema>;

const areBudgetsEqual = (a: GlobalHourlyBudget | null, b: GlobalHourlyBudget | null): boolean => {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return (
    a.enabled === b.enabled &&
    a.softLimit === b.softLimit &&
    a.degradedPerIpLimit === b.degradedPerIpLimit &&
    a.hardLimit === b.hardLimit
  );
};

export const areRateLimitRulesEqual = (a: RateLimitRule, b: RateLimitRule): boolean =>
  a.enabled === b.enabled &&
  a.perIp.windowSeconds === b.perIp.windowSeconds &&
  a.perIp.maxRequests === b.perIp.maxRequests &&
  a.perIp.blockSeconds === b.perIp.blockSeconds &&
  areBudgetsEqual(a.globalHourlyBudget, b.globalHourlyBudget) &&
  (a.message ?? undefined) === (b.message ?? undefined);

export interface ResolvedRateLimitRule {
  rule: RateLimitRule;
  source: RateLimitRuleSource;
}

export const resolveEffectiveRateLimitRule = (
  ruleKey: string,
  config: DynamicRateLimitConfig,
  catalogByKey: ReadonlyMap<string, RateLimitCatalogEntry>,
): ResolvedRateLimitRule => {
  const globalOverride = config.overrides[GLOBAL_DEFAULT_RULE_KEY];
  const globalEffectiveRule = globalOverride ?? DEFAULT_GLOBAL_RATE_LIMIT_RULE;

  if (ruleKey === GLOBAL_DEFAULT_RULE_KEY) {
    return {
      rule: globalEffectiveRule,
      source: globalOverride ? 'override' : 'contract_default',
    };
  }

  const ruleOverride = config.overrides[ruleKey];
  if (ruleOverride) {
    return { rule: ruleOverride, source: 'override' };
  }

  const entry = catalogByKey.get(ruleKey);
  if (entry?.hasExplicitDefault) {
    return { rule: entry.defaultRule, source: 'contract_default' };
  }

  return { rule: globalEffectiveRule, source: 'global_default' };
};

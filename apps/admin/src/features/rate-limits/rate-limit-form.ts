import type { StatusBadgeTone } from '@/components/StatusBadge';
import {
  AdminRateLimitConfigUpdateBodySchema,
  RATE_LIMIT_CONFIG_NOTE_MAX_LENGTH,
} from '@moelian/contracts/admin';
import type { AdminRateLimitConfigUpdateBody } from '@moelian/contracts/admin';
import {
  areRateLimitRulesEqual,
  DEFAULT_GLOBAL_RATE_LIMIT_RULE,
  GLOBAL_DEFAULT_RULE_KEY,
  RateLimitRuleSchema,
  resolveEffectiveRateLimitRule,
} from '@moelian/contracts/common';
import type {
  DynamicRateLimitConfig,
  RateLimitBudgetState,
  RateLimitCatalogEntry,
  RateLimitDomain,
  RateLimitRule,
  RateLimitRuleSource,
} from '@moelian/contracts/common';

export const RATE_LIMIT_NOTE_MAX_LENGTH = RATE_LIMIT_CONFIG_NOTE_MAX_LENGTH;

export const DEFAULT_HOURLY_BUDGET_TEMPLATE = {
  enabled: true,
  softLimit: 3000,
  degradedPerIpLimit: 4,
  hardLimit: 5000,
} as const;

export interface RateLimitConfigChange {
  readonly key: string;
  readonly ruleKey: string;
  readonly ruleLabel: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

type RuleDraftField =
  | 'windowSeconds'
  | 'maxRequests'
  | 'blockSeconds'
  | 'softLimit'
  | 'degradedPerIpLimit'
  | 'hardLimit'
  | 'message';

export interface RuleValidationResult {
  valid: boolean;
  formError: string | null;
  fieldErrors: Partial<Record<RuleDraftField, string>>;
}

const RULE_ISSUE_PATH_TO_FIELD: Readonly<Record<string, RuleDraftField>> = {
  'perIp.windowSeconds': 'windowSeconds',
  'perIp.maxRequests': 'maxRequests',
  'perIp.blockSeconds': 'blockSeconds',
  'globalHourlyBudget.softLimit': 'softLimit',
  'globalHourlyBudget.degradedPerIpLimit': 'degradedPerIpLimit',
  'globalHourlyBudget.hardLimit': 'hardLimit',
  message: 'message',
};

export const validateRateLimitRuleDraft = (rule: RateLimitRule): RuleValidationResult => {
  const parsed = RateLimitRuleSchema.safeParse(rule);
  if (parsed.success) {
    return { valid: true, formError: null, fieldErrors: {} };
  }

  const fieldErrors: Partial<Record<RuleDraftField, string>> = {};
  let formError: string | null = null;
  for (const issue of parsed.error.issues) {
    const path = issue.path.map(String).join('.');
    const mapped = RULE_ISSUE_PATH_TO_FIELD[path];
    if (mapped) {
      fieldErrors[mapped] ??= issue.message;
    } else {
      formError ??= issue.message;
    }
  }
  return { valid: false, formError, fieldErrors };
};

export const areDynamicConfigsEqual = (
  a: DynamicRateLimitConfig,
  b: DynamicRateLimitConfig,
): boolean => {
  const aKeys = Object.keys(a.overrides);
  const bKeys = Object.keys(b.overrides);
  if (aKeys.length !== bKeys.length) {
    return false;
  }
  for (const key of aKeys) {
    const aRule = a.overrides[key];
    const bRule = b.overrides[key];
    if (!aRule || !bRule || !areRateLimitRulesEqual(aRule, bRule)) {
      return false;
    }
  }
  return true;
};

export const normalizeRuleOverrideEntry = (
  overrides: Record<string, RateLimitRule>,
  entry: RateLimitCatalogEntry,
  nextRule: RateLimitRule,
): Record<string, RateLimitRule> => {
  const next = { ...overrides };
  const matchesExplicitDefault =
    entry.ruleKey === GLOBAL_DEFAULT_RULE_KEY
      ? areRateLimitRulesEqual(nextRule, DEFAULT_GLOBAL_RATE_LIMIT_RULE)
      : entry.hasExplicitDefault && areRateLimitRulesEqual(nextRule, entry.defaultRule);

  if (matchesExplicitDefault) {
    delete next[entry.ruleKey];
  } else {
    next[entry.ruleKey] = nextRule;
  }
  return next;
};

export const removeRuleOverrideEntry = (
  overrides: Record<string, RateLimitRule>,
  ruleKey: string,
): Record<string, RateLimitRule> => {
  if (!(ruleKey in overrides)) {
    return overrides;
  }
  const next = { ...overrides };
  delete next[ruleKey];
  return next;
};

export const formatPerIpSummary = (rule: RateLimitRule, unit: string): string => {
  if (!rule.enabled) {
    return '单 IP 限流已关闭';
  }
  const cooldown = rule.perIp.blockSeconds > 0 ? ` · 冷却 ${rule.perIp.blockSeconds}s` : '';
  return `${rule.perIp.maxRequests} ${unit}/${rule.perIp.windowSeconds}s${cooldown}`;
};

export const formatBudgetSummary = (rule: RateLimitRule, unit: string): string => {
  const budget = rule.globalHourlyBudget;
  if (!budget?.enabled) {
    return '未启用';
  }
  const hard =
    budget.hardLimit !== null ? ` · 硬顶 ${budget.hardLimit.toLocaleString('zh-CN')}` : ' · 无硬顶';
  return `软 ${budget.softLimit.toLocaleString('zh-CN')} ${unit}/h → ${budget.degradedPerIpLimit} ${unit}${hard}`;
};

export const diffDynamicRateLimitConfigs = (
  baseline: DynamicRateLimitConfig,
  draft: DynamicRateLimitConfig,
  catalogByKey: ReadonlyMap<string, RateLimitCatalogEntry>,
): Array<RateLimitConfigChange> => {
  const keys = new Set([...Object.keys(baseline.overrides), ...Object.keys(draft.overrides)]);
  const changes: Array<RateLimitConfigChange> = [];

  for (const ruleKey of [...keys].toSorted()) {
    const entry = catalogByKey.get(ruleKey);
    const ruleLabel = entry?.label ?? ruleKey;
    const unit = entry?.unit ?? '次';

    const beforeResolved = resolveEffectiveRateLimitRule(ruleKey, baseline, catalogByKey);
    const afterResolved = resolveEffectiveRateLimitRule(ruleKey, draft, catalogByKey);
    const beforeRule = beforeResolved.rule;
    const afterRule = afterResolved.rule;

    const beforePerIp = formatPerIpSummary(beforeRule, unit);
    const afterPerIp = formatPerIpSummary(afterRule, unit);
    if (beforePerIp !== afterPerIp) {
      changes.push({
        key: `${ruleKey}.perIp`,
        ruleKey,
        ruleLabel,
        label: '单 IP 限流规则',
        before: beforePerIp,
        after: afterPerIp,
      });
    }

    const beforeBudget = formatBudgetSummary(beforeRule, unit);
    const afterBudget = formatBudgetSummary(afterRule, unit);
    if (beforeBudget !== afterBudget) {
      changes.push({
        key: `${ruleKey}.budget`,
        ruleKey,
        ruleLabel,
        label: '全站小时预算阀',
        before: beforeBudget,
        after: afterBudget,
      });
    }

    const beforeMsg = beforeRule.message ?? '系统默认提示';
    const afterMsg = afterRule.message ?? '系统默认提示';
    if (beforeMsg !== afterMsg) {
      changes.push({
        key: `${ruleKey}.message`,
        ruleKey,
        ruleLabel,
        label: '429 自定义提示',
        before: beforeMsg,
        after: afterMsg,
      });
    }

    const hadOverride = ruleKey in baseline.overrides;
    const hasOverride = ruleKey in draft.overrides;
    if (
      hadOverride !== hasOverride &&
      beforePerIp === afterPerIp &&
      beforeBudget === afterBudget &&
      beforeMsg === afterMsg
    ) {
      changes.push({
        key: `${ruleKey}.override`,
        ruleKey,
        ruleLabel,
        label: '覆写绑定状态',
        before: hadOverride ? '独立覆写' : '跟随默认',
        after: hasOverride ? '独立覆写' : '跟随默认',
      });
    }
  }

  return changes;
};

export const toRateLimitUpdateBody = (
  config: DynamicRateLimitConfig,
  expectedVersion: number | null,
  note: string,
): AdminRateLimitConfigUpdateBody =>
  AdminRateLimitConfigUpdateBodySchema.parse({
    config,
    expectedVersion,
    note,
  });

export const describeBudgetState = (
  state: RateLimitBudgetState,
): { label: string; tone: StatusBadgeTone } => {
  if (state === 'degraded') {
    return { label: '软降级保护中', tone: 'warning' };
  }
  if (state === 'hard_blocked') {
    return { label: '硬熔断保护中', tone: 'danger' };
  }
  if (state === 'disabled') {
    return { label: '预算阀未开启', tone: 'neutral' };
  }
  return { label: '水位正常', tone: 'success' };
};

export const describeDomain = (
  domain: RateLimitDomain,
): { label: string; shortLabel: string; tone: StatusBadgeTone } => {
  if (domain === 'system') {
    return { label: '全站兜底', shortLabel: 'system', tone: 'accent' };
  }
  if (domain === 'public') {
    return { label: '公开读取', shortLabel: 'public', tone: 'success' };
  }
  if (domain === 'user') {
    return { label: '读者账号', shortLabel: 'user', tone: 'warning' };
  }
  return { label: '后台认证', shortLabel: 'auth', tone: 'neutral' };
};

export const describeRuleSource = (
  source: RateLimitRuleSource,
  isDraftModified: boolean,
): { label: string; tone: StatusBadgeTone } => {
  if (isDraftModified) {
    return { label: '草稿已改', tone: 'warning' };
  }
  if (source === 'override') {
    return { label: '线上覆写', tone: 'accent' };
  }
  if (source === 'contract_default') {
    return { label: '契约默认', tone: 'neutral' };
  }
  return { label: '继承兜底', tone: 'neutral' };
};

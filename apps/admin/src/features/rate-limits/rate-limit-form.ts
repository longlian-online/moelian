import type { GlobalFormValidationError } from '@tanstack/react-form';

import {
  AdminRateLimitConfigUpdateBodySchema,
  RATE_LIMIT_CONFIG_NOTE_MAX_LENGTH,
} from '@moelian/contracts/admin';
import type { AdminRateLimitConfigUpdateBody } from '@moelian/contracts/admin';
import { DEFAULT_PUBLIC_RATE_LIMIT_CONFIG } from '@moelian/contracts/common';
import type { PublicRateLimitBudgetState, PublicRateLimitConfig } from '@moelian/contracts/common';

export const RATE_LIMIT_CONFIG_FORM_ID = 'rate-limit-config-form';
export const RATE_LIMIT_NOTE_MAX_LENGTH = RATE_LIMIT_CONFIG_NOTE_MAX_LENGTH;

const DEFAULT_HARD_LIMIT_FALLBACK =
  DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterGlobalBudget.hourlyHardLimit ?? 5000;

export interface RateLimitFormValues {
  chapterEnabled: boolean;
  chapterWindowSeconds: number;
  chapterMaxRequests: number;
  chapterBlockSeconds: number;
  workDetailEnabled: boolean;
  workDetailWindowSeconds: number;
  workDetailMaxRequests: number;
  budgetEnabled: boolean;
  budgetHourlySoftLimit: number;
  budgetDegradedPerIpLimit: number;
  budgetHardLimitEnabled: boolean;
  budgetHourlyHardLimit: number;
  note: string;
}

export const configToRateLimitFormValues = (
  config: PublicRateLimitConfig,
  note = '',
): RateLimitFormValues => ({
  chapterEnabled: config.chapterPerIp.enabled,
  chapterWindowSeconds: config.chapterPerIp.windowSeconds,
  chapterMaxRequests: config.chapterPerIp.maxRequests,
  chapterBlockSeconds: config.chapterPerIp.blockSeconds,
  workDetailEnabled: config.workDetailPerIp.enabled,
  workDetailWindowSeconds: config.workDetailPerIp.windowSeconds,
  workDetailMaxRequests: config.workDetailPerIp.maxRequests,
  budgetEnabled: config.chapterGlobalBudget.enabled,
  budgetHourlySoftLimit: config.chapterGlobalBudget.hourlySoftLimit,
  budgetDegradedPerIpLimit: config.chapterGlobalBudget.degradedPerIpLimit,
  budgetHardLimitEnabled: config.chapterGlobalBudget.hourlyHardLimit !== null,
  budgetHourlyHardLimit: config.chapterGlobalBudget.hourlyHardLimit ?? DEFAULT_HARD_LIMIT_FALLBACK,
  note,
});

export const toRateLimitConfig = (values: RateLimitFormValues): PublicRateLimitConfig => ({
  schemaVersion: 1,
  chapterPerIp: {
    enabled: values.chapterEnabled,
    windowSeconds: values.chapterWindowSeconds,
    maxRequests: values.chapterMaxRequests,
    blockSeconds: values.chapterBlockSeconds,
  },
  workDetailPerIp: {
    enabled: values.workDetailEnabled,
    windowSeconds: values.workDetailWindowSeconds,
    maxRequests: values.workDetailMaxRequests,
  },
  chapterGlobalBudget: {
    enabled: values.budgetEnabled,
    hourlySoftLimit: values.budgetHourlySoftLimit,
    degradedPerIpLimit: values.budgetDegradedPerIpLimit,
    hourlyHardLimit: values.budgetHardLimitEnabled ? values.budgetHourlyHardLimit : null,
  },
});

export const toRateLimitUpdateBody = (
  values: RateLimitFormValues,
): AdminRateLimitConfigUpdateBody =>
  AdminRateLimitConfigUpdateBodySchema.parse({
    config: toRateLimitConfig(values),
    note: values.note,
  });

export interface RateLimitConfigChange {
  readonly key: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

interface RateLimitDiffDescriptor {
  readonly key: string;
  readonly label: string;
  readonly read: (config: PublicRateLimitConfig) => string;
}

const formatSwitch = (enabled: boolean): string => (enabled ? '开启' : '关闭');

const RATE_LIMIT_DIFF_DESCRIPTORS: ReadonlyArray<RateLimitDiffDescriptor> = [
  {
    key: 'chapterPerIp.enabled',
    label: '章节单 IP 限流开关',
    read: (config) => formatSwitch(config.chapterPerIp.enabled),
  },
  {
    key: 'chapterPerIp.windowSeconds',
    label: '章节统计时间窗',
    read: (config) => `${config.chapterPerIp.windowSeconds} 秒`,
  },
  {
    key: 'chapterPerIp.maxRequests',
    label: '章节窗口话数上限',
    read: (config) => `${config.chapterPerIp.maxRequests} 话`,
  },
  {
    key: 'chapterPerIp.blockSeconds',
    label: '章节超限冷却时长',
    read: (config) =>
      config.chapterPerIp.blockSeconds > 0
        ? `${config.chapterPerIp.blockSeconds} 秒`
        : '0 秒（仅至窗末）',
  },
  {
    key: 'chapterGlobalBudget.enabled',
    label: '全站小时预算保护阀',
    read: (config) => formatSwitch(config.chapterGlobalBudget.enabled),
  },
  {
    key: 'chapterGlobalBudget.hourlySoftLimit',
    label: '小时软降级红线',
    read: (config) => `${config.chapterGlobalBudget.hourlySoftLimit.toLocaleString('zh-CN')} 话/h`,
  },
  {
    key: 'chapterGlobalBudget.degradedPerIpLimit',
    label: '降级后单 IP 章节上限',
    read: (config) => `${config.chapterGlobalBudget.degradedPerIpLimit} 话`,
  },
  {
    key: 'chapterGlobalBudget.hourlyHardLimit',
    label: '小时硬熔断顶',
    read: (config) =>
      config.chapterGlobalBudget.hourlyHardLimit !== null
        ? `${config.chapterGlobalBudget.hourlyHardLimit.toLocaleString('zh-CN')} 话/h`
        : '关闭（仅软降级）',
  },
  {
    key: 'workDetailPerIp.enabled',
    label: '作品详情单 IP 限流开关',
    read: (config) => formatSwitch(config.workDetailPerIp.enabled),
  },
  {
    key: 'workDetailPerIp.windowSeconds',
    label: '作品详情统计时间窗',
    read: (config) => `${config.workDetailPerIp.windowSeconds} 秒`,
  },
  {
    key: 'workDetailPerIp.maxRequests',
    label: '作品详情窗口上限',
    read: (config) => `${config.workDetailPerIp.maxRequests} 次`,
  },
];

export const diffRateLimitConfigs = (
  baseline: PublicRateLimitConfig,
  draft: PublicRateLimitConfig,
): ReadonlyArray<RateLimitConfigChange> => {
  const changes: Array<RateLimitConfigChange> = [];
  for (const descriptor of RATE_LIMIT_DIFF_DESCRIPTORS) {
    const before = descriptor.read(baseline);
    const after = descriptor.read(draft);
    if (before !== after) {
      changes.push({
        key: descriptor.key,
        label: descriptor.label,
        before,
        after,
      });
    }
  }
  return changes;
};

export const areRateLimitConfigsEqual = (
  a: PublicRateLimitConfig,
  b: PublicRateLimitConfig,
): boolean =>
  a.chapterPerIp.enabled === b.chapterPerIp.enabled &&
  a.chapterPerIp.windowSeconds === b.chapterPerIp.windowSeconds &&
  a.chapterPerIp.maxRequests === b.chapterPerIp.maxRequests &&
  a.chapterPerIp.blockSeconds === b.chapterPerIp.blockSeconds &&
  a.workDetailPerIp.enabled === b.workDetailPerIp.enabled &&
  a.workDetailPerIp.windowSeconds === b.workDetailPerIp.windowSeconds &&
  a.workDetailPerIp.maxRequests === b.workDetailPerIp.maxRequests &&
  a.chapterGlobalBudget.enabled === b.chapterGlobalBudget.enabled &&
  a.chapterGlobalBudget.hourlySoftLimit === b.chapterGlobalBudget.hourlySoftLimit &&
  a.chapterGlobalBudget.degradedPerIpLimit === b.chapterGlobalBudget.degradedPerIpLimit &&
  a.chapterGlobalBudget.hourlyHardLimit === b.chapterGlobalBudget.hourlyHardLimit;

const ISSUE_PATH_TO_FIELD_MAP: Readonly<Record<string, keyof RateLimitFormValues>> = {
  note: 'note',
  'config.chapterPerIp.enabled': 'chapterEnabled',
  'config.chapterPerIp.windowSeconds': 'chapterWindowSeconds',
  'config.chapterPerIp.maxRequests': 'chapterMaxRequests',
  'config.chapterPerIp.blockSeconds': 'chapterBlockSeconds',
  'config.workDetailPerIp.enabled': 'workDetailEnabled',
  'config.workDetailPerIp.windowSeconds': 'workDetailWindowSeconds',
  'config.workDetailPerIp.maxRequests': 'workDetailMaxRequests',
  'config.chapterGlobalBudget.enabled': 'budgetEnabled',
  'config.chapterGlobalBudget.hourlySoftLimit': 'budgetHourlySoftLimit',
  'config.chapterGlobalBudget.degradedPerIpLimit': 'budgetDegradedPerIpLimit',
  'config.chapterGlobalBudget.hourlyHardLimit': 'budgetHourlyHardLimit',
};

export const validateRateLimitFormValues = (
  values: RateLimitFormValues,
): GlobalFormValidationError<RateLimitFormValues> | undefined => {
  const parsed = AdminRateLimitConfigUpdateBodySchema.safeParse({
    config: toRateLimitConfig(values),
    note: values.note,
  });
  if (parsed.success) {
    return undefined;
  }

  const fields: Partial<Record<keyof RateLimitFormValues, string>> = {};
  let formError: string | undefined;

  for (const issue of parsed.error.issues) {
    const joinedPath = issue.path.map(String).join('.');
    const mappedField = ISSUE_PATH_TO_FIELD_MAP[joinedPath];
    if (mappedField !== undefined) {
      fields[mappedField] ??= issue.message;
    } else {
      formError ??= issue.message;
    }
  }

  return {
    ...(formError !== undefined ? { form: formError } : {}),
    fields,
  };
};

export const resolveFirstFieldError = (errors: ReadonlyArray<unknown>): string | null => {
  for (const entry of errors) {
    if (typeof entry === 'string' && entry.trim().length > 0) {
      return entry;
    }
  }
  return null;
};

export const describeBudgetState = (
  state: PublicRateLimitBudgetState,
): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } => {
  if (state === 'degraded') {
    return { label: '软降级保护中', tone: 'warning' };
  }
  if (state === 'hard_blocked') {
    return { label: '硬熔断保护中', tone: 'danger' };
  }
  if (state === 'disabled') {
    return { label: '预算阀已关闭', tone: 'neutral' };
  }
  return { label: '水位正常', tone: 'success' };
};

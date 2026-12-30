import { describe, expect, it } from 'vitest';

import {
  AdminRateLimitConfigUpdateBodySchema,
  DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
  PUBLIC_RATE_LIMIT_CONFIG_BOUNDS,
  PublicRateLimitConfigSchema,
} from '../src';

describe('PublicRateLimitConfigSchema', () => {
  it('默认配置通过校验并满足约定初始值', () => {
    const parsed = PublicRateLimitConfigSchema.parse(DEFAULT_PUBLIC_RATE_LIMIT_CONFIG);
    expect(parsed).toEqual({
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
    });
  });

  it('允许关闭硬熔断（hourlyHardLimit: null）与冷却时长为 0', () => {
    const parsed = PublicRateLimitConfigSchema.parse({
      ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
      chapterPerIp: {
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterPerIp,
        blockSeconds: 0,
      },
      chapterGlobalBudget: {
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterGlobalBudget,
        hourlyHardLimit: null,
      },
    });
    expect(parsed.chapterPerIp.blockSeconds).toBe(0);
    expect(parsed.chapterGlobalBudget.hourlyHardLimit).toBeNull();
  });

  it('校验各数值上下限及未知字段', () => {
    expect(
      PublicRateLimitConfigSchema.safeParse({
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
        chapterPerIp: {
          ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterPerIp,
          maxRequests: PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterMaxRequests.min - 1,
        },
      }).success,
    ).toBe(false);

    expect(
      PublicRateLimitConfigSchema.safeParse({
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
        chapterPerIp: {
          ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterPerIp,
          blockSeconds: PUBLIC_RATE_LIMIT_CONFIG_BOUNDS.chapterBlockSeconds.max + 1,
        },
      }).success,
    ).toBe(false);

    expect(
      PublicRateLimitConfigSchema.safeParse({
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
        extraField: true,
      }).success,
    ).toBe(false);
  });

  it('拒绝 degradedPerIpLimit 高于 chapterPerIp.maxRequests', () => {
    const result = PublicRateLimitConfigSchema.safeParse({
      ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
      chapterPerIp: {
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterPerIp,
        maxRequests: 8,
      },
      chapterGlobalBudget: {
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterGlobalBudget,
        degradedPerIpLimit: 10,
      },
    });
    expect(result.success).toBe(false);
    const issues = result.success ? [] : result.error.issues;
    expect(issues[0]?.path).toEqual(['chapterGlobalBudget', 'degradedPerIpLimit']);
  });

  it('拒绝 hourlyHardLimit 小于 hourlySoftLimit', () => {
    const result = PublicRateLimitConfigSchema.safeParse({
      ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
      chapterGlobalBudget: {
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterGlobalBudget,
        hourlySoftLimit: 4000,
        hourlyHardLimit: 3500,
      },
    });
    expect(result.success).toBe(false);
    const issues = result.success ? [] : result.error.issues;
    expect(issues[0]?.path).toEqual(['chapterGlobalBudget', 'hourlyHardLimit']);
  });

  it('AdminRateLimitConfigUpdateBodySchema 裁剪备注并校验最大长度', () => {
    const valid = AdminRateLimitConfigUpdateBodySchema.parse({
      config: DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
      note: '  首次上线配置  ',
    });
    expect(valid.note).toBe('首次上线配置');

    const tooLong = AdminRateLimitConfigUpdateBodySchema.safeParse({
      config: DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
      note: 'a'.repeat(201),
    });
    expect(tooLong.success).toBe(false);
  });
});

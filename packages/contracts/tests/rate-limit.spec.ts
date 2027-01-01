import { oc } from '@orpc/contract';
import { openapi } from '@orpc/openapi';
import { describe, expect, it } from 'vitest';

import {
  AdminRateLimitConfigUpdateBodySchema,
  areRateLimitRulesEqual,
  collectRateLimitCatalog,
  contract,
  DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
  DEFAULT_GLOBAL_RATE_LIMIT_RULE,
  DynamicRateLimitConfigSchema,
  GLOBAL_DEFAULT_RULE_KEY,
  RATE_LIMIT_RULE_BOUNDS,
  rateLimit,
  RateLimitRuleSchema,
  resolveEffectiveRateLimitRule,
} from '../src';
import type { RateLimitRule } from '../src';

const chapterDefaultRule: RateLimitRule = {
  enabled: true,
  perIp: { windowSeconds: 60, maxRequests: 10, blockSeconds: 60 },
  globalHourlyBudget: {
    enabled: true,
    softLimit: 3000,
    degradedPerIpLimit: 4,
    hardLimit: 5000,
  },
  message: '翻阅太快啦，休息一下再继续阅读吧',
};

describe('RateLimitRuleSchema & DynamicRateLimitConfigSchema', () => {
  it('默认全局配置与章节规则通过校验', () => {
    expect(RateLimitRuleSchema.parse(DEFAULT_GLOBAL_RATE_LIMIT_RULE)).toEqual({
      enabled: true,
      perIp: { windowSeconds: 60, maxRequests: 300, blockSeconds: 0 },
      globalHourlyBudget: null,
    });
    expect(RateLimitRuleSchema.parse(chapterDefaultRule)).toEqual(chapterDefaultRule);
    expect(DynamicRateLimitConfigSchema.parse(DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG)).toEqual({
      schemaVersion: 1,
      overrides: {},
    });
  });

  it('允许关闭硬熔断（hardLimit: null）与冷却时长为 0', () => {
    const parsed = RateLimitRuleSchema.parse({
      ...chapterDefaultRule,
      perIp: { ...chapterDefaultRule.perIp, blockSeconds: 0 },
      globalHourlyBudget: {
        enabled: true,
        softLimit: 2000,
        degradedPerIpLimit: 4,
        hardLimit: null,
      },
    });
    expect(parsed.perIp.blockSeconds).toBe(0);
    expect(parsed.globalHourlyBudget?.hardLimit).toBeNull();
  });

  it('校验上下限、空白自定义提示与未知字段', () => {
    expect(
      RateLimitRuleSchema.safeParse({
        ...DEFAULT_GLOBAL_RATE_LIMIT_RULE,
        perIp: {
          ...DEFAULT_GLOBAL_RATE_LIMIT_RULE.perIp,
          windowSeconds: RATE_LIMIT_RULE_BOUNDS.windowSeconds.min - 1,
        },
      }).success,
    ).toBe(false);

    expect(
      RateLimitRuleSchema.safeParse({
        ...DEFAULT_GLOBAL_RATE_LIMIT_RULE,
        message: '   ',
      }).success,
    ).toBe(false);

    expect(
      DynamicRateLimitConfigSchema.safeParse({
        schemaVersion: 1,
        overrides: {},
        extraField: true,
      }).success,
    ).toBe(false);
  });

  it('启用小时预算时拒绝 degradedPerIpLimit 高于 perIp.maxRequests 或 hardLimit 小于 softLimit', () => {
    const badDegraded = RateLimitRuleSchema.safeParse({
      ...chapterDefaultRule,
      perIp: { windowSeconds: 60, maxRequests: 8, blockSeconds: 60 },
      globalHourlyBudget: {
        enabled: true,
        softLimit: 3000,
        degradedPerIpLimit: 10,
        hardLimit: 5000,
      },
    });
    expect(badDegraded.success).toBe(false);
    expect(badDegraded.success ? [] : badDegraded.error.issues[0]?.path).toEqual([
      'globalHourlyBudget',
      'degradedPerIpLimit',
    ]);

    const badHardLimit = RateLimitRuleSchema.safeParse({
      ...chapterDefaultRule,
      globalHourlyBudget: {
        enabled: true,
        softLimit: 4000,
        degradedPerIpLimit: 4,
        hardLimit: 3500,
      },
    });
    expect(badHardLimit.success).toBe(false);
    expect(badHardLimit.success ? [] : badHardLimit.error.issues[0]?.path).toEqual([
      'globalHourlyBudget',
      'hardLimit',
    ]);
  });

  it('小时预算关闭时不阻断保存旧阈值数值', () => {
    const parsed = RateLimitRuleSchema.safeParse({
      ...chapterDefaultRule,
      perIp: { windowSeconds: 60, maxRequests: 2, blockSeconds: 0 },
      globalHourlyBudget: {
        enabled: false,
        softLimit: 4000,
        degradedPerIpLimit: 10,
        hardLimit: 3500,
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('AdminRateLimitConfigUpdateBodySchema 裁剪备注并校验长度与可选 expectedVersion', () => {
    const valid = AdminRateLimitConfigUpdateBodySchema.parse({
      config: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
      expectedVersion: 3,
      note: '  首次上线配置  ',
    });
    expect(valid.note).toBe('首次上线配置');
    expect(valid.expectedVersion).toBe(3);

    const tooLong = AdminRateLimitConfigUpdateBodySchema.safeParse({
      config: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
      note: 'a'.repeat(201),
    });
    expect(tooLong.success).toBe(false);
  });
});

describe('collectRateLimitCatalog & resolveEffectiveRateLimitRule', () => {
  it('从完整 contract 自动派生受管目录，排除 admin 路由并包含 global.default 与全部显式策略', () => {
    const catalog = collectRateLimitCatalog(contract);
    const byKey = new Map(catalog.map((entry) => [entry.ruleKey, entry]));

    expect(catalog[0]?.ruleKey).toBe(GLOBAL_DEFAULT_RULE_KEY);
    expect(catalog.every((entry) => !entry.routes.some((r) => r.path.startsWith('/admin')))).toBe(
      true,
    );

    const chapter = byKey.get('public.chapters.getContent');
    expect(chapter).toBeDefined();
    if (!chapter) throw new Error('missing chapter catalog entry');
    expect(chapter.domain).toBe('public');
    expect(chapter.featured).toBe(true);
    expect(chapter.unit).toBe('话');
    expect(chapter.routes).toEqual([
      { method: 'GET', path: '/public/chapters/{id}/content', summary: '获取公开章节阅读内容' },
    ]);
    expect(areRateLimitRulesEqual(chapter.defaultRule, chapterDefaultRule)).toBe(true);

    const workDetail = byKey.get('public.works.get');
    expect(workDetail?.defaultRule.perIp).toEqual({
      windowSeconds: 60,
      maxRequests: 60,
      blockSeconds: 0,
    });

    const suggest = byKey.get('public.works.suggest');
    expect(suggest?.hasExplicitDefault).toBe(false);
    expect(suggest?.defaultRule).toEqual(DEFAULT_GLOBAL_RATE_LIMIT_RULE);

    const sendCode = byKey.get('user.auth.sendCode');
    expect(sendCode?.featured).toBe(true);
    expect(sendCode?.defaultRule.perIp).toEqual({
      windowSeconds: 600,
      maxRequests: 5,
      blockSeconds: 0,
    });

    expect(byKey.has('auth.login')).toBe(true);
    expect(byKey.has('public.feedbacks.submit')).toBe(true);
  });

  it('支持多个路由通过 meta.key 共享同一桶，并在 defaultRule 冲突时快速失败', () => {
    const sharedRule: RateLimitRule = {
      enabled: true,
      perIp: { windowSeconds: 60, maxRequests: 12, blockSeconds: 30 },
      globalHourlyBudget: null,
    };
    const sharedRouter = {
      user: {
        create: oc.meta(
          openapi({ method: 'POST', path: '/user/items', summary: '创建条目' }),
          rateLimit({ key: 'user.items.write', label: '条目写入组', defaultRule: sharedRule }),
        ),
        update: oc.meta(
          openapi({ method: 'PATCH', path: '/user/items/{id}', summary: '更新条目' }),
          rateLimit({ key: 'user.items.write', defaultRule: sharedRule }),
        ),
      },
    };

    const catalog = collectRateLimitCatalog(sharedRouter);
    const shared = catalog.find((entry) => entry.ruleKey === 'user.items.write');
    expect(shared?.label).toBe('条目写入组');
    expect(shared?.routes).toHaveLength(2);

    const conflictingRouter = {
      user: {
        a: oc.meta(
          openapi({ method: 'POST', path: '/user/a' }),
          rateLimit({ key: 'user.shared', defaultRule: sharedRule }),
        ),
        b: oc.meta(
          openapi({ method: 'POST', path: '/user/b' }),
          rateLimit({
            key: 'user.shared',
            defaultRule: {
              ...sharedRule,
              perIp: { windowSeconds: 60, maxRequests: 20, blockSeconds: 0 },
            },
          }),
        ),
      },
    };
    expect(() => collectRateLimitCatalog(conflictingRouter)).toThrow('冲突的 defaultRule');
  });

  it('按 override > 显式契约默认 > global.default 优先级解析生效规则', () => {
    const catalog = collectRateLimitCatalog(contract);
    const byKey = new Map(catalog.map((entry) => [entry.ruleKey, entry]));
    const customGlobal: RateLimitRule = {
      enabled: true,
      perIp: { windowSeconds: 60, maxRequests: 180, blockSeconds: 15 },
      globalHourlyBudget: null,
    };
    const customSuggest: RateLimitRule = {
      enabled: true,
      perIp: { windowSeconds: 60, maxRequests: 25, blockSeconds: 0 },
      globalHourlyBudget: null,
    };

    const config = {
      schemaVersion: 1 as const,
      overrides: {
        [GLOBAL_DEFAULT_RULE_KEY]: customGlobal,
        'public.works.suggest': customSuggest,
      },
    };

    expect(resolveEffectiveRateLimitRule('public.works.suggest', config, byKey)).toEqual({
      rule: customSuggest,
      source: 'override',
    });
    const workDetailEntry = byKey.get('public.works.get');
    if (!workDetailEntry) throw new Error('missing workDetail catalog entry');
    expect(resolveEffectiveRateLimitRule('public.works.get', config, byKey)).toEqual({
      rule: workDetailEntry.defaultRule,
      source: 'contract_default',
    });
    expect(resolveEffectiveRateLimitRule('public.works.list', config, byKey)).toEqual({
      rule: customGlobal,
      source: 'global_default',
    });
    expect(resolveEffectiveRateLimitRule(GLOBAL_DEFAULT_RULE_KEY, config, byKey)).toEqual({
      rule: customGlobal,
      source: 'override',
    });
  });
});

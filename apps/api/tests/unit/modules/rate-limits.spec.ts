import { Controller, Get } from '@nestjs/common';
import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { AppOrpcModule } from '#infra/orpc/orpc.module.ts';
import { Public } from '#infra/security/auth.decorators.ts';
import { RateLimitEvaluatorRegistry } from '#infra/security/rate-limit-evaluator.ts';
import type { RateLimitDecision } from '#infra/security/rate-limit-evaluator.ts';
import { SkipRateLimit } from '#infra/security/rate-limit.decorator.ts';
import { RedisRateLimitStorage } from '#infra/security/redis-rate-limit.storage.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import type {
  AppConfigDetail,
  AppConfigHistoryItem,
  AppConfigsService,
} from '#modules/app-configs/app-configs.service.ts';
import {
  buildLastHourDescriptors,
  computeChangedRuleKeys,
  computePercentile,
  formatDynamicRateLimitSummary,
  resolveRuleBudgetState,
  secondsUntilNextHour,
  toSiteDayBucket,
  toSiteHourBucket,
} from '#modules/rate-limits/rate-limit-bucket.helper.ts';
import { RateLimitConfigService } from '#modules/rate-limits/rate-limit-config.service.ts';
import { RateLimitEvaluatorService } from '#modules/rate-limits/rate-limit-evaluator.service.ts';
import { RateLimitMetricsService } from '#modules/rate-limits/rate-limit-metrics.service.ts';
import {
  buildHourlyMetricsKey,
  METRIC_FIELD_ALLOWED,
  METRIC_FIELD_BLOCKED,
} from '#modules/rate-limits/rate-limits.constants.ts';
import { RateLimitsMapper } from '#modules/rate-limits/rate-limits.mapper.ts';
import { collectRateLimitCatalog, contract } from '@moelian/contracts';
import type { AdminRateLimitVersionsOutput } from '@moelian/contracts/admin';
import {
  DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
  GLOBAL_DEFAULT_RULE_KEY,
} from '@moelian/contracts/common';
import type { DynamicRateLimitConfig, RateLimitRule } from '@moelian/contracts/common';
import { publicContract } from '@moelian/contracts/public';

import { configureApiApp } from '../../../src/app.module.ts';

const createEnvConfig = (keyPrefix = 'moelian'): AppConfigService =>
  ({
    redis: { url: undefined, keyPrefix },
  }) as unknown as AppConfigService;

const createLogger = (): {
  logger: AppLoggerService;
  warn: ReturnType<typeof vi.fn<(...args: Array<unknown>) => void>>;
} => {
  const warn = vi.fn<(...args: Array<unknown>) => void>();
  return {
    logger: { warn } as unknown as AppLoggerService,
    warn,
  };
};

const CATALOG = collectRateLimitCatalog(contract);
const CATALOG_BY_KEY = new Map(CATALOG.map((entry) => [entry.ruleKey, entry]));
const CHAPTER_KEY = 'public.chapters.getContent';
const WORK_DETAIL_KEY = 'public.works.get';
const SUGGEST_KEY = 'public.works.suggest';

const CHAPTER_ENTRY = CATALOG_BY_KEY.get(CHAPTER_KEY);
if (!CHAPTER_ENTRY) {
  throw new Error(`Missing catalog entry: ${CHAPTER_KEY}`);
}
const CHAPTER_DEFAULT_RULE = CHAPTER_ENTRY.defaultRule;

describe('rate-limit bucket helpers', () => {
  it('按站点时区 Asia/Shanghai 正确计算小时桶、日桶、百分位与预算状态', () => {
    // 2026-12-30T11:30:00Z = 2026-12-30 19:30:00 CST
    const ts = Date.parse('2026-12-30T11:30:00.000Z');
    expect(toSiteHourBucket(ts)).toBe('2026123019');
    expect(toSiteDayBucket(ts)).toBe('20261230');
    expect(secondsUntilNextHour(ts)).toBe(1800);
    expect(computePercentile([10, 20, 30, 40, 100], 95)).toBe(100);
    expect(computePercentile([], 95)).toBe(0);
    expect(resolveRuleBudgetState(CHAPTER_DEFAULT_RULE, 500)).toBe('normal');
    expect(resolveRuleBudgetState(CHAPTER_DEFAULT_RULE, 3000)).toBe('degraded');
    expect(resolveRuleBudgetState(CHAPTER_DEFAULT_RULE, 5000)).toBe('hard_blocked');
    expect(
      resolveRuleBudgetState(
        {
          ...CHAPTER_DEFAULT_RULE,
          globalHourlyBudget: null,
        },
        9999,
      ),
    ).toBe('disabled');

    const nextConfig: DynamicRateLimitConfig = {
      schemaVersion: 1,
      overrides: {
        [SUGGEST_KEY]: {
          enabled: true,
          perIp: { windowSeconds: 60, maxRequests: 25, blockSeconds: 15 },
          globalHourlyBudget: null,
        },
      },
    };
    const changed = computeChangedRuleKeys(DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG, nextConfig);
    expect(changed).toEqual([SUGGEST_KEY]);
    expect(formatDynamicRateLimitSummary(nextConfig, CATALOG_BY_KEY, changed)).toContain(
      '25次/60s',
    );
  });
});

describe('RateLimitConfigService', () => {
  it('校验未知策略键、剥离冗余显式默认覆写、命中 5 秒短缓存并在更新/回滚后刷新', async () => {
    const getMock = vi
      .fn<() => Promise<{ version: number | null; value: DynamicRateLimitConfig }>>()
      .mockResolvedValue({ version: 1, value: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG });

    const suggestRule: RateLimitRule = {
      enabled: true,
      perIp: { windowSeconds: 60, maxRequests: 20, blockSeconds: 0 },
      globalHourlyBudget: null,
    };
    const updatedConfig: DynamicRateLimitConfig = {
      schemaVersion: 1,
      overrides: {
        [SUGGEST_KEY]: suggestRule,
      },
    };
    const setMock = vi
      .fn<
        (
          key: string,
          value: DynamicRateLimitConfig,
          options: { expectedVersion?: number | null },
        ) => Promise<AppConfigDetail<DynamicRateLimitConfig>>
      >()
      .mockResolvedValue({
        version: 2,
        value: updatedConfig,
        note: '收紧搜索联想',
        operatorNickname: '管理员',
        updatedAt: new Date('2026-12-30T12:00:00.000Z'),
      });
    const rollbackMock = vi
      .fn<() => Promise<AppConfigDetail<DynamicRateLimitConfig>>>()
      .mockResolvedValue({
        version: 3,
        value: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
        note: '回滚至 v1',
        operatorNickname: '管理员',
        updatedAt: new Date('2026-12-30T12:05:00.000Z'),
      });
    const historyItems: Array<AppConfigHistoryItem<DynamicRateLimitConfig>> = [
      {
        version: 2,
        isActive: true,
        value: updatedConfig,
        note: '收紧搜索联想',
        operatorNickname: '管理员',
        createdAt: new Date('2026-12-30T12:00:00.000Z'),
      },
      {
        version: 1,
        isActive: false,
        value: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
        note: '初始版本',
        operatorNickname: '管理员',
        createdAt: new Date('2026-12-30T11:00:00.000Z'),
      },
    ];
    const appConfigs = {
      get: getMock,
      set: setMock,
      rollback: rollbackMock,
      getDetail: vi.fn<() => Promise<AppConfigDetail<DynamicRateLimitConfig>>>(),
      listHistory: vi
        .fn<
          () => Promise<{
            items: Array<AppConfigHistoryItem<DynamicRateLimitConfig>>;
            total: number;
          }>
        >()
        .mockResolvedValue({ items: historyItems, total: 2 }),
    } as unknown as AppConfigsService;

    const service = new RateLimitConfigService(appConfigs, new RateLimitsMapper());

    await expect(
      service.updateConfig(
        {
          config: {
            schemaVersion: 1,
            overrides: {
              'public.nonexistent.route': suggestRule,
            },
          },
        },
        1,
      ),
    ).rejects.toBeInstanceOf(AppError);

    const first = await service.getActiveConfig();
    const second = await service.getActiveConfig();
    expect(first.version).toBe(1);
    expect(second.version).toBe(1);
    expect(getMock).toHaveBeenCalledTimes(1);

    await service.updateConfig(
      {
        config: {
          schemaVersion: 1,
          overrides: {
            [CHAPTER_KEY]: CHAPTER_DEFAULT_RULE,
            [SUGGEST_KEY]: suggestRule,
          },
        },
        expectedVersion: 1,
        note: '收紧搜索联想',
      },
      1,
    );
    expect(setMock).toHaveBeenCalledWith(
      expect.any(String),
      { schemaVersion: 1, overrides: { [SUGGEST_KEY]: suggestRule } },
      expect.objectContaining({ expectedVersion: 1 }),
    );

    const afterUpdate = await service.getActiveConfig();
    expect(afterUpdate.version).toBe(2);
    expect(afterUpdate.config.overrides[SUGGEST_KEY]?.perIp.maxRequests).toBe(20);
    expect(getMock).toHaveBeenCalledTimes(1);

    const versions = await service.listVersions({ page: 1, limit: 15 });
    expect(versions.items[0]?.changedKeys).toEqual([SUGGEST_KEY]);

    await service.rollbackToVersion(1, 1);
    const afterRollback = await service.getActiveConfig();
    expect(afterRollback.version).toBe(3);
    expect(afterRollback.config.overrides).toEqual({});
  });
});

describe('RateLimitEvaluatorService', () => {
  it('按规则目录执行独立限流，并支持对任意未声明路由动态覆写及全局兜底生效', async () => {
    const activeConfig: DynamicRateLimitConfig = {
      schemaVersion: 1,
      overrides: {
        [WORK_DETAIL_KEY]: {
          enabled: true,
          perIp: { windowSeconds: 60, maxRequests: 2, blockSeconds: 0 },
          globalHourlyBudget: null,
        },
        [SUGGEST_KEY]: {
          enabled: true,
          perIp: { windowSeconds: 60, maxRequests: 1, blockSeconds: 30 },
          globalHourlyBudget: null,
          message: '搜索太快啦',
        },
        [GLOBAL_DEFAULT_RULE_KEY]: {
          enabled: true,
          perIp: { windowSeconds: 60, maxRequests: 2, blockSeconds: 0 },
          globalHourlyBudget: null,
        },
      },
    };
    const configService = {
      catalog: CATALOG,
      catalogByKey: CATALOG_BY_KEY,
      getActiveConfig: vi
        .fn<() => Promise<{ version: number | null; config: DynamicRateLimitConfig }>>()
        .mockResolvedValue({ version: 1, config: activeConfig }),
    } as unknown as RateLimitConfigService;

    const recordAllowed = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const recordBlocked = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const metricsService = {
      getCurrentHourRequests: vi.fn<() => Promise<number>>().mockResolvedValue(120),
      recordAllowed,
      recordBlocked,
    } as unknown as RateLimitMetricsService;

    const storage = new RedisRateLimitStorage(null, createEnvConfig());
    const service = new RateLimitEvaluatorService(configService, metricsService, storage);

    try {
      // 1. 章节接口遵循契约默认 10 话/60s + 60s 冷却
      for (let i = 0; i < 10; i += 1) {
        await expect(service.evaluate(CHAPTER_KEY, '198.51.100.10')).resolves.toEqual({
          allowed: true,
        });
      }
      await expect(service.evaluate(CHAPTER_KEY, '198.51.100.10')).resolves.toMatchObject({
        allowed: false,
        scope: 'ip',
        ruleKey: CHAPTER_KEY,
      });

      // 2. 原本无显式规则的搜索联想接口动态覆写为 1 次/60s + 30s 冷却
      await expect(service.evaluate(SUGGEST_KEY, '198.51.100.10')).resolves.toEqual({
        allowed: true,
      });
      await expect(service.evaluate(SUGGEST_KEY, '198.51.100.10')).resolves.toMatchObject({
        allowed: false,
        scope: 'ip',
        ruleKey: SUGGEST_KEY,
        retryAfterSeconds: 30,
        message: '搜索太快啦',
      });

      // 3. 未单独覆写的普通接口自动继承 global.default 覆写（2 次/60s）
      await expect(service.evaluate('public.works.list', '198.51.100.10')).resolves.toEqual({
        allowed: true,
      });
      await expect(service.evaluate('public.works.list', '198.51.100.10')).resolves.toEqual({
        allowed: true,
      });
      await expect(service.evaluate('public.works.list', '198.51.100.10')).resolves.toMatchObject({
        allowed: false,
        scope: 'ip',
        ruleKey: 'public.works.list',
      });
    } finally {
      storage.onApplicationShutdown();
    }
  });

  it('全站小时水位触及软降级红线时收紧单 IP 上限，触及硬顶返回 global 429', async () => {
    let simulatedHourRequests = 3_000;
    const configService = {
      catalog: CATALOG,
      catalogByKey: CATALOG_BY_KEY,
      getActiveConfig: vi
        .fn<() => Promise<{ version: number | null; config: DynamicRateLimitConfig }>>()
        .mockResolvedValue({ version: 1, config: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG }),
    } as unknown as RateLimitConfigService;

    const metricsService = {
      getCurrentHourRequests: vi
        .fn<() => Promise<number>>()
        .mockImplementation(() => Promise.resolve(simulatedHourRequests)),
      recordAllowed: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      recordBlocked: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    } as unknown as RateLimitMetricsService;

    const storage = new RedisRateLimitStorage(null, createEnvConfig());
    const service = new RateLimitEvaluatorService(configService, metricsService, storage);

    try {
      for (let i = 0; i < 4; i += 1) {
        await expect(service.evaluate(CHAPTER_KEY, '198.51.100.22')).resolves.toEqual({
          allowed: true,
        });
      }
      const fifth = await service.evaluate(CHAPTER_KEY, '198.51.100.22');
      expect(fifth).toMatchObject({
        allowed: false,
        scope: 'ip',
        ruleKey: CHAPTER_KEY,
      });

      simulatedHourRequests = 5_000;
      const hardBlocked = await service.evaluate(
        CHAPTER_KEY,
        '198.51.100.99',
        undefined,
        Date.parse('2026-12-30T11:59:10.000Z'),
      );
      expect(hardBlocked).toMatchObject({
        allowed: false,
        scope: 'global',
        ruleKey: CHAPTER_KEY,
        retryAfterSeconds: 50,
      });
    } finally {
      storage.onApplicationShutdown();
    }
  });
});

describe('RateLimitMetricsService', () => {
  it('按 ruleKey 聚合 Redis 168 小时桶、24h HLL、Top 10 来源 IP 与版本锚点', async () => {
    const nowMs = Date.parse('2026-12-30T12:20:00.000Z'); // 20:20 CST
    const descriptors = buildLastHourDescriptors(nowMs, 168);
    const currentBucket = descriptors.at(-1)?.hourBucket ?? '';
    const prevBucket = descriptors.at(-2)?.hourBucket ?? '';
    const prefix = 'prod';

    const hourData = new Map<string, Record<string, string>>([
      [
        buildHourlyMetricsKey(prefix, CHAPTER_KEY, prevBucket),
        {
          [METRIC_FIELD_ALLOWED]: '420',
          [METRIC_FIELD_BLOCKED]: '30',
        },
      ],
      [
        buildHourlyMetricsKey(prefix, CHAPTER_KEY, currentBucket),
        {
          [METRIC_FIELD_ALLOWED]: '680',
          [METRIC_FIELD_BLOCKED]: '20',
        },
      ],
    ]);

    const createMainPipeline = () => {
      const ops: Array<() => [Error | null, unknown]> = [];
      const pipe = {
        hgetall(key: string) {
          ops.push(() => [null, hourData.get(key) ?? {}]);
          return pipe;
        },
        pfcount() {
          ops.push(() => [null, 3]);
          return pipe;
        },
        zrevrange(key: string) {
          if (key.includes('top-blocked:20261230')) {
            ops.push(() => [null, ['112.22.226.23', '45', '203.0.113.8', '5']]);
          } else if (key.includes('top-active:20261230')) {
            ops.push(() => [null, ['112.22.226.23', '820', '203.0.113.9', '60']]);
          } else {
            ops.push(() => [null, []]);
          }
          return pipe;
        },
        hmget(key: string, ...ips: Array<string>) {
          ops.push(() => [
            null,
            ips.map((ip) =>
              key.includes('top-active-peak:20261230') && ip === '112.22.226.23' ? '10' : null,
            ),
          ]);
          return pipe;
        },
        zscore(key: string, ip: string) {
          ops.push(() => [
            null,
            key.includes('top-blocked:20261230') && ip === '112.22.226.23' ? '45' : null,
          ]);
          return pipe;
        },
        exec: () => Promise.resolve(ops.map((run) => run())),
      };
      return pipe;
    };

    const redis = {
      pipeline: () => createMainPipeline(),
      hmget: vi.fn<(key: string, ...ips: Array<string>) => Promise<Array<string | null>>>(
        (key, ...ips) =>
          Promise.resolve(
            ips.map((ip) =>
              key.includes('top-blocked-last:20261230') && ip === '112.22.226.23'
                ? String(nowMs - 60_000)
                : null,
            ),
          ),
      ),
    } as unknown as Redis;

    const configService = {
      catalog: CATALOG,
      catalogByKey: CATALOG_BY_KEY,
      getCatalogEntryOrThrow: (ruleKey: string) => {
        const entry = CATALOG_BY_KEY.get(ruleKey);
        if (!entry) throw new AppError('BAD_REQUEST');
        return entry;
      },
      getActiveConfig: vi
        .fn<() => Promise<{ version: number | null; config: DynamicRateLimitConfig }>>()
        .mockResolvedValue({ version: 2, config: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG }),
      listVersions: vi.fn<() => Promise<AdminRateLimitVersionsOutput>>().mockResolvedValue({
        items: [
          {
            version: 2,
            isActive: true,
            config: DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG,
            changedKeys: [CHAPTER_KEY],
            summary: '章节阅读内容: 10话/60s 冷却60s',
            note: '收紧单 IP 冷却',
            operatorNickname: '管理员',
            createdAt: new Date(nowMs - 10 * 60_000).toISOString(),
          },
        ],
        total: 1,
      }),
    } as unknown as RateLimitConfigService;

    const { logger } = createLogger();
    const service = new RateLimitMetricsService(
      redis,
      createEnvConfig(prefix),
      configService,
      logger,
    );

    const output = await service.getAdminMetrics({ ruleKey: CHAPTER_KEY, range: '24h' }, nowMs);
    expect(output.ruleKey).toBe(CHAPTER_KEY);
    expect(output.unit).toBe('话');
    expect(output.collectedHours).toBe(2);
    expect(output.summary.currentHourRequests).toBe(680);
    expect(output.summary.totalRequests24h).toBe(1100);
    expect(output.summary.blocked24h).toBe(50);
    expect(output.summary.blockedUniqueIps24h).toBe(3);
    expect(output.summary.peak7dHour).toBe(680);
    expect(output.summary.eveningAvg7dHour).toBe(550);
    expect(output.summary.budgetState).toBe('normal');
    expect(output.trend).toHaveLength(24);
    expect(output.versionMarkers).toHaveLength(1);
    expect(output.versionMarkers[0]?.version).toBe(2);
    expect(output.topBlockedIps[0]).toEqual({
      ip: '112.22.226.23',
      count: 45,
      lastHitAt: new Date(nowMs - 60_000).toISOString(),
    });
    expect(output.topActiveIps[0]).toEqual({
      ip: '112.22.226.23',
      count: 820,
      peakPerMin: 10,
      blockedCount: 45,
    });

    const liveBudgets = await service.getLiveBudgets(DEFAULT_DYNAMIC_RATE_LIMIT_CONFIG, nowMs);
    expect(liveBudgets).toHaveLength(1);
    expect(liveBudgets[0]).toMatchObject({
      ruleKey: CHAPTER_KEY,
      currentHourRequests: 680,
      blocked24h: 50,
      budgetState: 'normal',
    });
  });
});

@Controller()
class RateLimitProbeController {
  @Public()
  @Implement(publicContract.works.suggest)
  suggest() {
    return implement(publicContract.works.suggest).handler(() => []);
  }

  @Public()
  @Get('admin/rate-limit-exempt-probe')
  adminProbe() {
    return { exempt: true };
  }

  @Public()
  @SkipRateLimit()
  @Get('public/skip-probe')
  skipProbe() {
    return { skipped: true };
  }
}

describe('AppRateLimitGuard 契约自动解析与 CORS maxAge HTTP 集成', () => {
  it('无需控制器装饰器自动解析契约 ruleKey、豁免 /admin/* 与 @SkipRateLimit，并返回统一 429 与 CORS maxAge', async () => {
    const evaluateCalls: Array<string> = [];
    const decisionMock = vi
      .fn<(ruleKey: string) => Promise<RateLimitDecision>>()
      .mockImplementation((ruleKey) => {
        evaluateCalls.push(ruleKey);
        if (evaluateCalls.length === 1) {
          return Promise.resolve({ allowed: true });
        }
        return Promise.resolve({
          allowed: false,
          retryAfterSeconds: 60,
          scope: 'ip',
          ruleKey,
          message: '翻阅太快啦，休息一下再继续阅读吧',
        });
      });

    const moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          env: {
            NODE_ENV: 'test',
            DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_test',
            JWT_SECRET: 'rate-limit-guard-test-jwt-secret-32-chars-min',
            MAIN_ALLOWED_ORIGINS: 'https://moelian.example.com',
            ADMIN_ALLOWED_ORIGINS: 'https://admin.example.com',
          },
        }),
        ObservabilityModule,
        ErrorsModule,
        AppOrpcModule,
        SecurityModule,
      ],
      controllers: [RateLimitProbeController],
    }).compile();

    moduleRef.get(RateLimitEvaluatorRegistry).register({
      evaluate: (ruleKey) => decisionMock(ruleKey),
    });

    const app = moduleRef.createNestApplication<NestNodeApplication>(new NodeAdapter(), {
      bodyParser: false,
    });
    configureApiApp(app, app.get(AppConfigService));
    await app.init();

    try {
      const server = app.getHttpServer();
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve());
      });
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      const baseUrl = `http://127.0.0.1:${port}`;

      const preflight = await fetch(`${baseUrl}/public/works/suggest`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://moelian.example.com',
          'Access-Control-Request-Method': 'GET',
        },
      });
      expect(preflight.headers.get('access-control-max-age')).toBe('86400');

      const adminRes = await fetch(`${baseUrl}/admin/rate-limit-exempt-probe`);
      expect(adminRes.status).toBe(200);
      const skipRes = await fetch(`${baseUrl}/public/skip-probe`);
      expect(skipRes.status).toBe(200);
      expect(evaluateCalls).toEqual([]);

      const okRes = await fetch(`${baseUrl}/public/works/suggest?key=yuri`);
      expect(okRes.status).toBe(200);

      const blockedRes = await fetch(`${baseUrl}/public/works/suggest?key=yuri`);
      expect(blockedRes.status).toBe(429);
      expect(blockedRes.headers.get('retry-after')).toBe('60');
      const body = (await blockedRes.json()) as {
        code: string;
        message: string;
        data?: { retryAfterSeconds?: number; scope?: string; ruleKey?: string };
      };
      expect(body.code).toBe('TOO_MANY_REQUESTS');
      expect(body.data).toEqual({
        retryAfterSeconds: 60,
        scope: 'ip',
        ruleKey: SUGGEST_KEY,
      });
      expect(evaluateCalls).toEqual([SUGGEST_KEY, SUGGEST_KEY]);
    } finally {
      await app.close();
    }
  });
});

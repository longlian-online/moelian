import { Controller, Get } from '@nestjs/common';
import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { Public } from '#infra/security/auth.decorators.ts';
import { PublicRateLimitEvaluatorRegistry } from '#infra/security/public-rate-limit-evaluator.ts';
import type { PublicRateLimitDecision } from '#infra/security/public-rate-limit-evaluator.ts';
import { PublicRateLimit } from '#infra/security/public-rate-limit.decorator.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import type {
  AppConfigDetail,
  AppConfigsService,
} from '#modules/app-configs/app-configs.service.ts';
import { PublicRateLimitService } from '#modules/rate-limits/public-rate-limit.service.ts';
import {
  buildLastHourDescriptors,
  computePercentile,
  formatRateLimitConfigSummary,
  resolveBudgetState,
  secondsUntilNextHour,
  toSiteDayBucket,
  toSiteHourBucket,
} from '#modules/rate-limits/rate-limit-bucket.helper.ts';
import { RateLimitConfigService } from '#modules/rate-limits/rate-limit-config.service.ts';
import { RateLimitMetricsService } from '#modules/rate-limits/rate-limit-metrics.service.ts';
import {
  buildHourlyMetricsKey,
  METRIC_FIELD_CHAPTER_429,
  METRIC_FIELD_CHAPTER_TOTAL,
  METRIC_FIELD_WORK_DETAIL_429,
} from '#modules/rate-limits/rate-limits.constants.ts';
import { RateLimitsMapper } from '#modules/rate-limits/rate-limits.mapper.ts';
import type { AdminRateLimitVersionsOutput } from '@moelian/contracts/admin';
import { DEFAULT_PUBLIC_RATE_LIMIT_CONFIG } from '@moelian/contracts/common';
import type { PublicRateLimitConfig } from '@moelian/contracts/common';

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

describe('rate-limit bucket helpers', () => {
  it('按站点时区 Asia/Shanghai 正确计算小时桶、日桶与百分位', () => {
    // 2026-12-30T11:30:00Z = 2026-12-30 19:30:00 CST
    const ts = Date.parse('2026-12-30T11:30:00.000Z');
    expect(toSiteHourBucket(ts)).toBe('2026123019');
    expect(toSiteDayBucket(ts)).toBe('20261230');
    expect(secondsUntilNextHour(ts)).toBe(1800);
    expect(computePercentile([10, 20, 30, 40, 100], 95)).toBe(100);
    expect(computePercentile([], 95)).toBe(0);
    expect(resolveBudgetState(DEFAULT_PUBLIC_RATE_LIMIT_CONFIG, 500)).toBe('normal');
    expect(resolveBudgetState(DEFAULT_PUBLIC_RATE_LIMIT_CONFIG, 3000)).toBe('degraded');
    expect(resolveBudgetState(DEFAULT_PUBLIC_RATE_LIMIT_CONFIG, 5000)).toBe('hard_blocked');
    expect(
      resolveBudgetState(
        {
          ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
          chapterGlobalBudget: {
            ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterGlobalBudget,
            enabled: false,
          },
        },
        9999,
      ),
    ).toBe('disabled');
    expect(formatRateLimitConfigSummary(DEFAULT_PUBLIC_RATE_LIMIT_CONFIG)).toContain('10 话/60s');
  });
});

describe('RateLimitConfigService', () => {
  it('命中 5 秒本地短缓存，并在更新或回滚后立即刷新本地缓存', async () => {
    const getMock = vi
      .fn<() => Promise<{ version: number | null; value: PublicRateLimitConfig }>>()
      .mockResolvedValue({ version: 1, value: DEFAULT_PUBLIC_RATE_LIMIT_CONFIG });
    const updatedConfig: PublicRateLimitConfig = {
      ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
      chapterPerIp: {
        ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG.chapterPerIp,
        maxRequests: 15,
      },
    };
    const setMock = vi
      .fn<() => Promise<AppConfigDetail<PublicRateLimitConfig>>>()
      .mockResolvedValue({
        version: 2,
        value: updatedConfig,
        note: '放宽阈值',
        operatorNickname: '管理员',
        updatedAt: new Date('2026-12-30T12:00:00.000Z'),
      });
    const rollbackMock = vi
      .fn<() => Promise<AppConfigDetail<PublicRateLimitConfig>>>()
      .mockResolvedValue({
        version: 3,
        value: DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
        note: '回滚至 v1',
        operatorNickname: '管理员',
        updatedAt: new Date('2026-12-30T12:05:00.000Z'),
      });
    const appConfigs = {
      get: getMock,
      set: setMock,
      rollback: rollbackMock,
      getDetail: vi.fn<() => Promise<AppConfigDetail<PublicRateLimitConfig>>>(),
      listHistory: vi.fn<() => Promise<{ items: Array<never>; total: number }>>(),
    } as unknown as AppConfigsService;

    const service = new RateLimitConfigService(appConfigs, new RateLimitsMapper());

    const first = await service.getActiveConfig();
    const second = await service.getActiveConfig();
    expect(first.version).toBe(1);
    expect(second.version).toBe(1);
    expect(getMock).toHaveBeenCalledTimes(1);

    await service.updateConfig({ config: updatedConfig, note: '放宽阈值' }, 1);
    const afterUpdate = await service.getActiveConfig();
    expect(afterUpdate.version).toBe(2);
    expect(afterUpdate.config.chapterPerIp.maxRequests).toBe(15);
    expect(getMock).toHaveBeenCalledTimes(1);

    await service.rollbackToVersion(1, 1);
    const afterRollback = await service.getActiveConfig();
    expect(afterRollback.version).toBe(3);
    expect(afterRollback.config.chapterPerIp.maxRequests).toBe(10);
  });
});

describe('PublicRateLimitService', () => {
  it('单 IP 章节请求超过 10 话触发 60 秒冷却封禁，并按作品详情规则独立限流', async () => {
    const configService = {
      getActiveConfig: vi
        .fn<() => Promise<{ version: number | null; config: PublicRateLimitConfig }>>()
        .mockResolvedValue({
          version: 1,
          config: {
            ...DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
            workDetailPerIp: {
              enabled: true,
              windowSeconds: 60,
              maxRequests: 2,
            },
          },
        }),
    } as unknown as RateLimitConfigService;

    const recordChapterAllowed = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const recordChapterBlocked = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const recordWorkDetailBlocked = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const metricsService = {
      getCurrentHourChapterRequests: vi.fn<() => Promise<number>>().mockResolvedValue(120),
      recordChapterAllowed,
      recordChapterBlocked,
      recordWorkDetailBlocked,
    } as unknown as RateLimitMetricsService;

    const { logger } = createLogger();
    const service = new PublicRateLimitService(
      configService,
      metricsService,
      null,
      createEnvConfig(),
      logger,
    );

    try {
      for (let i = 0; i < 10; i += 1) {
        await expect(service.evaluate('chapter', '198.51.100.10')).resolves.toEqual({
          allowed: true,
        });
      }

      const blocked = await service.evaluate('chapter', '198.51.100.10');
      expect(blocked).toMatchObject({
        allowed: false,
        scope: 'ip',
      });
      expect(recordChapterAllowed).toHaveBeenCalledTimes(10);
      expect(recordChapterBlocked).toHaveBeenCalledTimes(1);

      await expect(service.evaluate('workDetail', '198.51.100.10')).resolves.toEqual({
        allowed: true,
      });
      await expect(service.evaluate('workDetail', '198.51.100.10')).resolves.toEqual({
        allowed: true,
      });
      const detailBlocked = await service.evaluate('workDetail', '198.51.100.10');
      expect(detailBlocked.allowed).toBe(false);
      expect(recordWorkDetailBlocked).toHaveBeenCalledTimes(1);
    } finally {
      service.onApplicationShutdown();
    }
  });

  it('全站小时水位触及软降级红线时将单 IP 章节上限收紧至 degradedPerIpLimit，触及硬顶返回 global 429', async () => {
    let simulatedHourRequests = 3_000;
    const configService = {
      getActiveConfig: vi
        .fn<() => Promise<{ version: number | null; config: PublicRateLimitConfig }>>()
        .mockResolvedValue({ version: 1, config: DEFAULT_PUBLIC_RATE_LIMIT_CONFIG }),
    } as unknown as RateLimitConfigService;

    const metricsService = {
      getCurrentHourChapterRequests: vi
        .fn<() => Promise<number>>()
        .mockImplementation(() => Promise.resolve(simulatedHourRequests)),
      recordChapterAllowed: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      recordChapterBlocked: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      recordWorkDetailBlocked: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    } as unknown as RateLimitMetricsService;

    const { logger } = createLogger();
    const service = new PublicRateLimitService(
      configService,
      metricsService,
      null,
      createEnvConfig(),
      logger,
    );

    try {
      // 软降级默认 degradedPerIpLimit = 4
      for (let i = 0; i < 4; i += 1) {
        await expect(service.evaluate('chapter', '198.51.100.22')).resolves.toEqual({
          allowed: true,
        });
      }
      const fifth = await service.evaluate('chapter', '198.51.100.22');
      expect(fifth).toMatchObject({
        allowed: false,
        scope: 'ip',
      });

      // 触及硬熔断（5000）
      simulatedHourRequests = 5_000;
      const hardBlocked = await service.evaluate(
        'chapter',
        '198.51.100.99',
        Date.parse('2026-12-30T11:59:10.000Z'),
      );
      expect(hardBlocked).toMatchObject({
        allowed: false,
        scope: 'global',
        retryAfterSeconds: 50,
      });
    } finally {
      service.onApplicationShutdown();
    }
  });
});

describe('RateLimitMetricsService', () => {
  it('聚合 Redis 168 小时桶、24h HLL、Top 10 来源 IP 与版本发布锚点', async () => {
    const nowMs = Date.parse('2026-12-30T12:20:00.000Z'); // 20:20 CST
    const descriptors = buildLastHourDescriptors(nowMs, 168);
    const currentBucket = descriptors.at(-1)?.hourBucket ?? '';
    const prevBucket = descriptors.at(-2)?.hourBucket ?? '';
    const prefix = 'prod';

    const hourData = new Map<string, Record<string, string>>([
      [
        buildHourlyMetricsKey(prefix, prevBucket),
        {
          [METRIC_FIELD_CHAPTER_TOTAL]: '420',
          [METRIC_FIELD_CHAPTER_429]: '30',
          [METRIC_FIELD_WORK_DETAIL_429]: '2',
        },
      ],
      [
        buildHourlyMetricsKey(prefix, currentBucket),
        {
          [METRIC_FIELD_CHAPTER_TOTAL]: '680',
          [METRIC_FIELD_CHAPTER_429]: '20',
          [METRIC_FIELD_WORK_DETAIL_429]: '1',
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
          } else if (key.includes('top-chapter:20261230')) {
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
              key.includes('top-chapter-peak:20261230') && ip === '112.22.226.23' ? '10' : null,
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
      getActiveConfig: vi
        .fn<() => Promise<{ version: number | null; config: PublicRateLimitConfig }>>()
        .mockResolvedValue({ version: 2, config: DEFAULT_PUBLIC_RATE_LIMIT_CONFIG }),
      listVersions: vi.fn<() => Promise<AdminRateLimitVersionsOutput>>().mockResolvedValue({
        items: [
          {
            version: 2,
            isActive: true,
            config: DEFAULT_PUBLIC_RATE_LIMIT_CONFIG,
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

    const output = await service.getAdminMetrics({ range: '24h' }, nowMs);
    expect(output.collectedHours).toBe(2);
    expect(output.summary.currentHourRequests).toBe(680);
    expect(output.summary.totalChapterRequests24h).toBe(1100);
    expect(output.summary.blocked24h).toBe(50);
    expect(output.summary.blockedUniqueIps24h).toBe(3);
    expect(output.summary.workDetailBlocked24h).toBe(3);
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
    expect(output.topChapterIps[0]).toEqual({
      ip: '112.22.226.23',
      count: 820,
      peakPerMin: 10,
      blockedCount: 45,
    });
  });
});

@Controller()
class RateLimitProbeController {
  @Public()
  @PublicRateLimit('chapter')
  @Get('public/chapters/probe')
  probeChapter() {
    return { ok: true };
  }
}

describe('PublicRateLimitGuard & CORS maxAge HTTP 集成', () => {
  it('拦截时返回 429、Retry-After 响应头与 scope，且预检返回 Access-Control-Max-Age: 86400', async () => {
    const decisionMock = vi
      .fn<() => Promise<PublicRateLimitDecision>>()
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({
        allowed: false,
        retryAfterSeconds: 60,
        scope: 'ip',
        message: '翻阅太快啦，休息一下再继续阅读吧',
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
        SecurityModule,
      ],
      controllers: [RateLimitProbeController],
    }).compile();

    moduleRef.get(PublicRateLimitEvaluatorRegistry).register({
      evaluate: () => decisionMock(),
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

      const preflight = await fetch(`${baseUrl}/public/chapters/probe`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://moelian.example.com',
          'Access-Control-Request-Method': 'GET',
        },
      });
      expect(preflight.headers.get('access-control-max-age')).toBe('86400');

      const okRes = await fetch(`${baseUrl}/public/chapters/probe`);
      expect(okRes.status).toBe(200);

      const blockedRes = await fetch(`${baseUrl}/public/chapters/probe`);
      expect(blockedRes.status).toBe(429);
      expect(blockedRes.headers.get('retry-after')).toBe('60');
      const body = (await blockedRes.json()) as {
        code: string;
        message: string;
        data?: { retryAfterSeconds?: number; scope?: string };
      };
      expect(body.code).toBe('TOO_MANY_REQUESTS');
      expect(body.data).toEqual({ retryAfterSeconds: 60, scope: 'ip' });
    } finally {
      await app.close();
    }
  });
});

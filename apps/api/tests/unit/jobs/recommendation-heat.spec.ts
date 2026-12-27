import { Reflector } from '@nestjs/core';
import { Locks, LocksEvents, LocksStorage } from '@nestjs/locks';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { JobRegistryService } from '#infra/scheduler/job-registry.service.ts';
import { JobRunnerService } from '#infra/scheduler/job-runner.service.ts';
import { RecommendationHeatScheduler } from '#jobs/recommendation-heat/recommendation-heat.scheduler.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { AppConfigsService } from '#modules/app-configs/app-configs.service.ts';
import { RecommendationConfigService } from '#modules/recommendations/recommendation-config.service.ts';
import { RecommendationHeatService } from '#modules/recommendations/recommendation-heat.service.ts';
import { RecommendationMetricsService } from '#modules/recommendations/recommendation-metrics.service.ts';
import { RecommendationStoreService } from '#modules/recommendations/recommendation-store.service.ts';
import { RecommendationsMapper } from '#modules/recommendations/recommendations.mapper.ts';
import { RecommendationsRepository } from '#modules/recommendations/recommendations.repository.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import {
  DEFAULT_RECOMMENDATION_CONFIG,
  RECOMMENDATION_HEAT_REFRESH_JOB,
  RECOMMENDATION_METRICS_REFRESH_JOB,
  SITE_TIME_ZONE,
} from '@moelian/contracts/common';
import { AccountStatus, ContentType, LengthType, PublishStatus, SerialStatus } from '@moelian/db';

import { createFakeRedis } from '../../helpers/fake-redis.ts';
import type { FakeRedisController } from '../../helpers/fake-redis.ts';
import { createFakeOrchestrator, createFakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const ENV_CONFIG = { redis: { keyPrefix: 'moelian' } } as unknown as AppConfigService;

const createMockLogger = (): AppLoggerService =>
  ({
    info: vi.fn<(...args: Array<unknown>) => void>(),
    warn: vi.fn<(...args: Array<unknown>) => void>(),
    error: vi.fn<(...args: Array<unknown>) => void>(),
    debug: vi.fn<(...args: Array<unknown>) => void>(),
  }) as unknown as AppLoggerService;

const createLocks = (): Locks => new Locks(new LocksStorage(), new LocksEvents());

describe('RecommendationHeatScheduler & RecommendationHeatService（PGlite 真实 CTE 与幂等验证）', () => {
  let testDb: PgliteTestDb;
  let fakeRedis: FakeRedisController;
  let store: RecommendationStoreService;
  let configService: RecommendationConfigService;
  let heatService: RecommendationHeatService;
  let metricsService: RecommendationMetricsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    fakeRedis = createFakeRedis();
    const logger = createMockLogger();

    const storage = createFakeStorage();
    const orchestrator = createFakeOrchestrator();
    const resourceUrlService = new ResourceUrlService(storage);
    const resourcesService = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger,
      resourceUrlService,
    );
    const analyticsQueryService = new AnalyticsQueryService(
      testDb.db,
      new AnalyticsRepository(testDb.db),
      new AnalyticsMapper(resourceUrlService),
    );
    const worksService = new WorksService(
      testDb.db,
      new WorksRepository(testDb.db),
      new WorksMapper(resourceUrlService),
      resourcesService,
      analyticsQueryService,
    );

    const mapper = new RecommendationsMapper();
    const appConfigs = new AppConfigsService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);
    store = new RecommendationStoreService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);
    configService = new RecommendationConfigService(appConfigs, store, mapper);
    const repository = new RecommendationsRepository(testDb.db);
    heatService = new RecommendationHeatService(
      repository,
      configService,
      store,
      worksService,
      mapper,
    );
    metricsService = new RecommendationMetricsService(testDb.db, repository, configService);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    fakeRedis.clear();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('Cron 元数据固定每小时 :10 并绑定 SITE_TIME_ZONE，cron.enabled=false 时跳过且异常记录 job.failed', async () => {
    const handler: unknown = Object.getOwnPropertyDescriptor(
      RecommendationHeatScheduler.prototype,
      'handleHeatRefresh',
    )?.value;
    expect(handler).toBeTypeOf('function');
    if (typeof handler !== 'function') return;

    const cronOptions = new Reflector().get<{
      name?: string;
      timeZone?: string;
      cronTime?: string;
    }>('SCHEDULE_CRON_OPTIONS', handler);
    expect(cronOptions).toEqual({
      name: RECOMMENDATION_HEAT_REFRESH_JOB,
      timeZone: SITE_TIME_ZONE,
      cronTime: '0 10 * * * *',
    });

    const disabledRunner = new JobRunnerService(
      { cron: { enabled: false } } as unknown as AppConfigService,
      createLocks(),
      createMockLogger(),
    );
    const disabledScheduler = new RecommendationHeatScheduler(
      disabledRunner,
      new JobRegistryService(),
      heatService,
      metricsService,
    );
    disabledScheduler.onModuleInit();
    await expect(disabledScheduler.handleHeatRefresh()).resolves.toEqual({ status: 'disabled' });

    const errorMock = vi.fn<(...args: Array<unknown>) => void>();
    const logger = {
      info: vi.fn<(...args: Array<unknown>) => void>(),
      warn: vi.fn<(...args: Array<unknown>) => void>(),
      error: errorMock,
      debug: vi.fn<(...args: Array<unknown>) => void>(),
    } as unknown as AppLoggerService;
    const registry = new JobRegistryService();
    const enabledRunner = new JobRunnerService(
      { cron: { enabled: true } } as unknown as AppConfigService,
      createLocks(),
      logger,
    );
    const scheduler = new RecommendationHeatScheduler(
      enabledRunner,
      registry,
      heatService,
      metricsService,
    );
    scheduler.onModuleInit();
    expect(registry.get(RECOMMENDATION_HEAT_REFRESH_JOB)?.allowManualTrigger).toBe(true);
    expect(registry.get(RECOMMENDATION_METRICS_REFRESH_JOB)?.allowManualTrigger).toBe(true);

    const boom = new Error('cte failed');
    const spy = vi.spyOn(heatService, 'refreshHeatRankings').mockRejectedValueOnce(boom);
    await expect(scheduler.handleHeatRefresh()).resolves.toMatchObject({ status: 'failed' });
    expect(errorMock).toHaveBeenCalledWith(
      '定时任务执行失败',
      expect.objectContaining({
        event: 'job.failed',
        job_name: RECOMMENDATION_HEAT_REFRESH_JOB,
        error: boom,
      }),
    );
    spy.mockRestore();
  });

  it('同 runAt 连续两次重算严格幂等，且 windowDays=1 在站点零点 00:10 重算时保留过去 24h 热度不清榜', async () => {
    await testDb.db.work.createMany({
      data: [
        {
          id: 1,
          title: '热门漫画',
          author: '作者 A',
          content_type: ContentType.Manga,
          length_type: LengthType.Medium,
          serial_status: SerialStatus.Serializing,
          status: PublishStatus.Published,
        },
        {
          id: 2,
          title: '热门小说',
          author: '作者 B',
          content_type: ContentType.Novel,
          length_type: LengthType.Long,
          serial_status: SerialStatus.Serializing,
          status: PublishStatus.Published,
        },
      ],
    });

    const admin = await testDb.db.admin.create({
      data: {
        username: 'heat_admin',
        password: 'hashed_password',
        nickname: '热度管理员',
        status: AccountStatus.Active,
      },
    });

    await configService.updateConfig(
      {
        config: {
          ...DEFAULT_RECOMMENDATION_CONFIG,
          hot: {
            ...DEFAULT_RECOMMENDATION_CONFIG.hot,
            windowDays: 1,
            halfLifeDays: 2,
            weights: { detailView: 1, chapterView: 3, chapterCompletion: 10, favorite: 8 },
          },
        },
        note: '测试 1 天滚动窗口零点不断崖',
      },
      admin.id,
    );

    // 2026-12-14T16:10:00Z 即东八区 2026-12-15 00:10；前一小时 23:00（15:00Z）属于过去 24h 窗口内（d=0）。
    const midnightRunAt = new Date('2026-12-14T16:10:00.000Z');
    await testDb.db.workHourlyMetric.createMany({
      data: [
        {
          stat_hour: new Date('2026-12-14T15:00:00.000Z'),
          work_id: 1,
          detail_views: 5n,
          chapter_views: 2n,
          chapter_completions: 1n,
        },
        {
          stat_hour: new Date('2026-12-14T10:00:00.000Z'),
          work_id: 2,
          detail_views: 2n,
          chapter_views: 0n,
          chapter_completions: 3n,
        },
        {
          // 超出 24h 滚动窗口外的数据不应计入
          stat_hour: new Date('2026-12-13T15:00:00.000Z'),
          work_id: 1,
          detail_views: 100n,
          chapter_views: 100n,
          chapter_completions: 100n,
        },
      ],
    });

    const first = await heatService.refreshHeatRankings(midnightRunAt);
    expect(first).toMatchObject({
      computedAt: midnightRunAt,
      allCount: 2,
      mangaCount: 1,
      novelCount: 1,
    });

    const firstAllBoard = await store.getHotLeaderboard('ALL', 10);
    // work 2: 2*1 + 3*10 = 32；work 1: 5*1 + 2*3 + 1*10 = 21
    expect(firstAllBoard).toEqual([
      { workId: 2, score: 32 },
      { workId: 1, score: 21 },
    ]);

    const second = await heatService.refreshHeatRankings(midnightRunAt);
    expect(second).toEqual(first);
    expect(await store.getHotLeaderboard('ALL', 10)).toEqual(firstAllBoard);
  });

  it('previewHotRankings 在草稿调小 maxRankSize 时仍完整读取线上榜单对比真实排名升降', async () => {
    const workIds = Array.from({ length: 60 }, (_, idx) => idx + 1);
    await testDb.db.work.createMany({
      data: workIds.map((id) => ({
        id,
        title: `作品 ${id}`,
        author: '作者',
        content_type: ContentType.Manga,
        length_type: LengthType.Short,
        serial_status: SerialStatus.Completed,
        status: PublishStatus.Published,
      })),
    });

    // 模拟线上热榜共 60 部，作品 #60 当前排在线上第 55 名（超出草稿 maxRankSize=50 的截断线）。
    const liveBoard = workIds.map((id, idx) => ({
      workId: id,
      score: 1000 - idx,
    }));
    const targetIdx = liveBoard.findIndex((entry) => entry.workId === 55);
    expect(targetIdx).toBe(54);
    await store.replaceHotLeaderboard('ALL', liveBoard);

    const now = new Date('2026-12-15T04:00:00.000Z');
    await testDb.db.workHourlyMetric.create({
      data: {
        stat_hour: new Date('2026-12-15T03:00:00.000Z'),
        work_id: 55,
        detail_views: 1n,
        chapter_views: 1n,
        chapter_completions: 50n,
      },
    });

    const preview = await heatService.previewHotRankings(
      {
        draftHotConfig: {
          ...DEFAULT_RECOMMENDATION_CONFIG.hot,
          maxRankSize: 50,
          weights: { detailView: 1, chapterView: 1, chapterCompletion: 20, favorite: 0 },
        },
        limit: 10,
      },
      now,
    );

    expect(preview.items).toHaveLength(1);
    expect(preview.items[0]).toMatchObject({
      draftRank: 1,
      liveRank: 55,
      rankDelta: 54,
    });
  });
});

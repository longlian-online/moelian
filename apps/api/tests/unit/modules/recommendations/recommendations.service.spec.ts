import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { AppConfigsService } from '#modules/app-configs/app-configs.service.ts';
import { HotRecallService } from '#modules/recommendations/channels/hot-recall.service.ts';
import { LatestRecallService } from '#modules/recommendations/channels/latest-recall.service.ts';
import { RecommendationConfigService } from '#modules/recommendations/recommendation-config.service.ts';
import { RecommendationStoreService } from '#modules/recommendations/recommendation-store.service.ts';
import { RecommendationsMapper } from '#modules/recommendations/recommendations.mapper.ts';
import { RecommendationsService } from '#modules/recommendations/recommendations.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import { DEFAULT_RECOMMENDATION_CONFIG } from '@moelian/contracts/common';
import { AccountStatus, ContentType, LengthType, PublishStatus, SerialStatus } from '@moelian/db';

import type { FakeRedisController } from '../../../helpers/fake-redis.ts';
import { createFakeRedis } from '../../../helpers/fake-redis.ts';
import { createFakeOrchestrator, createFakeStorage } from '../../../helpers/fake-storage.ts';
import type { PgliteTestDb } from '../../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../../helpers/pglite-db.ts';

const ENV_CONFIG = { redis: { keyPrefix: 'moelian' } } as unknown as AppConfigService;

describe('RecommendationsService（PGlite 真实迁移回放与全链路混排/兜底/沙盒预览）', () => {
  let testDb: PgliteTestDb;
  let fakeRedis: FakeRedisController;
  let store: RecommendationStoreService;
  let configService: RecommendationConfigService;
  let service: RecommendationsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    fakeRedis = createFakeRedis();
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
      error: vi.fn<() => void>(),
      debug: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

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

    const hotRecall = new HotRecallService(store);
    const latestRecall = new LatestRecallService(testDb.db, store);
    service = new RecommendationsService(
      testDb.db,
      [hotRecall, latestRecall],
      configService,
      store,
      worksService,
      mapper,
    );
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    fakeRedis.clear();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('双路穿插混排、dismiss 长期排除、全量下发写入短期去重与只读沙盒预览零副作用', async () => {
    const workIds = [100, 101, 102, 103, 201, 202, 203, 204, 205];
    await testDb.db.work.createMany({
      data: workIds.map((id) => ({
        id,
        title: `作品 ${id}`,
        author: '测试作者',
        content_type: ContentType.Manga,
        length_type: LengthType.Medium,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      })),
    });

    const admin = await testDb.db.admin.create({
      data: {
        username: 'rec_admin',
        password: 'hashed_password',
        nickname: '推荐管理员',
        status: AccountStatus.Active,
      },
    });

    await configService.updateConfig(
      {
        config: {
          ...DEFAULT_RECOMMENDATION_CONFIG,
          weights: { latest: 50, hot: 50 },
        },
        note: '测试对半混排',
      },
      admin.id,
    );

    await store.replaceHotLeaderboard('ALL', [
      { workId: 100, score: 120 },
      { workId: 101, score: 110 },
      { workId: 102, score: 100 },
      { workId: 103, score: 90 },
    ]);

    const visitorId = '22222222-2222-4222-8222-222222222222';
    const subjectKey = `a:${visitorId}`;

    await expect(service.dismissWork({ visitorId, workId: 9999 })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    await service.dismissWork({ visitorId, workId: 100 });
    await store.addShortTermDedup(subjectKey, 'ALL', [101], 3600);

    const feed = await service.getPublicFeed({ limit: 4, visitorId });
    expect(feed.items.map((item) => item.work.id)).toEqual([102, 205, 103, 204]);
    expect(feed.items.map((item) => item.recallSource)).toEqual(['hot', 'latest', 'hot', 'latest']);

    // 本轮下发的全部作品（含最新路 205/204）均写入短期去重集，防止后续立刻从热度路撞脸。
    const dedupAfterFeed = await store.getShortTermDedup(subjectKey, 'ALL');
    expect([...dedupAfterFeed].toSorted((a, b) => a - b)).toEqual([101, 102, 103, 204, 205]);
    const cursorBeforePreview = await store.getLatestCursor(subjectKey, 'ALL');
    expect(cursorBeforePreview).toMatchObject({ head: 205, tail: 204 });

    // 只读沙盒对比预览：热榜候选已全部进入短期去重集，因此线上 50:50 配置会自动由最新路 100% 原位兜底，且不污染游标。
    const preview = await service.previewFeed({
      draftConfig: {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        weights: { latest: 100, hot: 0 },
      },
      limit: 4,
      subjectMode: 'visitor_id',
      visitorId,
    });
    expect(preview.live.sourceCounts).toEqual({ latest: 4, hot: 0, interest: 0 });
    expect(preview.live.fallbackCount).toBe(2);
    expect(preview.draft.sourceCounts).toEqual({ latest: 4, hot: 0, interest: 0 });
    expect(preview.draft.fallbackCount).toBe(0);

    expect(await store.getLatestCursor(subjectKey, 'ALL')).toEqual(cursorBeforePreview);
    expect(
      [...(await store.getShortTermDedup(subjectKey, 'ALL'))].toSorted((a, b) => a - b),
    ).toEqual([101, 102, 103, 204, 205]);
  });

  it('登录读者推荐流与不感兴趣绑定 u:<userId> 主体，与匿名访客状态完全隔离', async () => {
    await testDb.db.work.createMany({
      data: [301, 302, 303, 304].map((id) => ({
        id,
        title: `作品 ${id}`,
        author: '测试作者',
        content_type: ContentType.Manga,
        length_type: LengthType.Medium,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      })),
    });
    await store.replaceHotLeaderboard('ALL', [
      { workId: 301, score: 500 },
      { workId: 302, score: 400 },
    ]);

    const userId = 42;
    const userSubjectKey = `u:${userId}`;
    const visitorId = '22222222-2222-4222-8222-222222222222';

    await expect(service.dismissUserWork(userId, { workId: 9999 })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    await service.dismissUserWork(userId, { workId: 301 });
    const userFeed = await service.getUserFeed(userId, { limit: 4 });
    expect(userFeed.items.map((item) => item.work.id)).not.toContain(301);
    expect(userFeed.items).toHaveLength(3);
    expect(await store.getLatestCursor(userSubjectKey, 'ALL')).not.toBeNull();

    // 匿名访客不受登录读者排除集与游标影响，仍可收到 301。
    const anonFeed = await service.getPublicFeed({ limit: 4, visitorId });
    expect(anonFeed.items.map((item) => item.work.id)).toContain(301);
  });
});

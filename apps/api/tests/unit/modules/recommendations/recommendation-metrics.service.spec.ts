import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AppConfigsService } from '#modules/app-configs/app-configs.service.ts';
import { RecommendationConfigService } from '#modules/recommendations/recommendation-config.service.ts';
import { RecommendationMetricsService } from '#modules/recommendations/recommendation-metrics.service.ts';
import { RecommendationStoreService } from '#modules/recommendations/recommendation-store.service.ts';
import { RecommendationsMapper } from '#modules/recommendations/recommendations.mapper.ts';
import { RecommendationsRepository } from '#modules/recommendations/recommendations.repository.ts';
import { DEFAULT_RECOMMENDATION_CONFIG } from '@moelian/contracts/common';
import {
  AccountStatus,
  ContentType,
  LengthType,
  PublishStatus,
  RecommendationExclusionReason,
  SerialStatus,
} from '@moelian/db';

import type { FakeRedisController } from '../../../helpers/fake-redis.ts';
import { createFakeRedis } from '../../../helpers/fake-redis.ts';
import type { PgliteTestDb } from '../../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../../helpers/pglite-db.ts';

const ENV_CONFIG = { redis: { keyPrefix: 'moelian' } } as unknown as AppConfigService;

const createMockLogger = (): AppLoggerService =>
  ({
    warn: vi.fn<() => void>(),
    error: vi.fn<() => void>(),
    info: vi.fn<() => void>(),
    debug: vi.fn<() => void>(),
  }) as unknown as AppLoggerService;

describe('RecommendationMetricsService（PGlite 真实分区表聚合、版本标记与诊断）', () => {
  let testDb: PgliteTestDb;
  let fakeRedis: FakeRedisController;
  let configService: RecommendationConfigService;
  let metricsService: RecommendationMetricsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    fakeRedis = createFakeRedis();
    const logger = createMockLogger();

    const repository = new RecommendationsRepository(testDb.db);
    const mapper = new RecommendationsMapper();
    const appConfigs = new AppConfigsService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);
    const store = new RecommendationStoreService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);
    configService = new RecommendationConfigService(appConfigs, store, mapper);
    metricsService = new RecommendationMetricsService(testDb.db, repository, configService);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    fakeRedis.clear();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('精确汇总双路曝光/点击/开读/完读/不感兴趣、环比增量、顺位衰减、分区过滤与配置版本标记', async () => {
    const now = new Date('2026-12-27T12:00:00.000Z');
    const inWindow = new Date('2026-12-26T10:00:00.000Z');
    const prevWindow = new Date('2026-12-18T10:00:00.000Z');

    const admin = await testDb.db.admin.create({
      data: {
        username: 'metrics_admin',
        password: 'hashed_password',
        nickname: '指标管理员',
        status: AccountStatus.Active,
      },
    });

    await testDb.db.work.createMany({
      data: [
        {
          id: 501,
          title: '指标测试漫画',
          author: '作者',
          content_type: ContentType.Manga,
          length_type: LengthType.Medium,
          serial_status: SerialStatus.Serializing,
          status: PublishStatus.Published,
        },
        {
          id: 502,
          title: '指标测试小说',
          author: '作者',
          content_type: ContentType.Novel,
          length_type: LengthType.Long,
          serial_status: SerialStatus.Serializing,
          status: PublishStatus.Published,
        },
      ],
    });

    // 发布一条落在 7d 窗口内的配置快照（latest: 50 / hot: 50）
    await configService.updateConfig(
      {
        config: {
          ...DEFAULT_RECOMMENDATION_CONFIG,
          weights: { latest: 50, hot: 50 },
        },
        note: '调高热榜权重',
      },
      admin.id,
    );
    await testDb.db.appConfig.updateMany({
      where: { version: 1 },
      data: { created_at: inWindow },
    });

    const reqId = randomUUID();
    // 写入本周期事件：漫画 2 次 hot 曝光（pos 1, 2）+ 1 次 hot 点击（pos 1）+ 1 次归因开读 + 1 次归因完读；
    // 小说 8 次 latest 曝光（pos 1..8）+ 1 次 latest 点击（pos 8）
    await testDb.db.analyticsEvent.createMany({
      data: [
        {
          event_id: randomUUID(),
          event_type: 'moelian.rec_impression',
          work_id: 501,
          properties: { requestId: reqId, recallSource: 'hot', position: 1 },
          received_at: inWindow,
        },
        {
          event_id: randomUUID(),
          event_type: 'moelian.rec_impression',
          work_id: 501,
          properties: { requestId: reqId, recallSource: 'hot', position: 2 },
          received_at: inWindow,
        },
        {
          event_id: randomUUID(),
          event_type: 'moelian.rec_click',
          work_id: 501,
          properties: { requestId: reqId, recallSource: 'hot', position: 1 },
          received_at: inWindow,
        },
        {
          event_id: randomUUID(),
          event_type: 'chapter_view',
          work_id: 501,
          properties: { attribution: { requestId: reqId, recallSource: 'hot', position: 1 } },
          received_at: inWindow,
        },
        {
          event_id: randomUUID(),
          event_type: 'chapter_complete',
          work_id: 501,
          properties: { attribution: { requestId: reqId, recallSource: 'hot', position: 1 } },
          received_at: inWindow,
        },
        ...Array.from({ length: 8 }, (_, idx) => ({
          event_id: randomUUID(),
          event_type: 'moelian.rec_impression',
          work_id: 502,
          properties: { requestId: reqId, recallSource: 'latest', position: idx + 1 },
          received_at: inWindow,
        })),
        {
          event_id: randomUUID(),
          event_type: 'moelian.rec_click',
          work_id: 502,
          properties: { requestId: reqId, recallSource: 'latest', position: 8 },
          received_at: inWindow,
        },
        // 上一周期：10 次曝光 1 次点击（CTR = 10%），用于验证环比
        ...Array.from({ length: 10 }, () => ({
          event_id: randomUUID(),
          event_type: 'moelian.rec_impression',
          work_id: 501,
          properties: { requestId: reqId, recallSource: 'hot', position: 1 },
          received_at: prevWindow,
        })),
        {
          event_id: randomUUID(),
          event_type: 'moelian.rec_click',
          work_id: 501,
          properties: { requestId: reqId, recallSource: 'hot', position: 1 },
          received_at: prevWindow,
        },
      ],
    });

    await testDb.db.recommendationExclusion.create({
      data: {
        subject_key: 'u:1',
        work_id: 502,
        reason: RecommendationExclusionReason.Dismissed,
        created_at: inWindow,
      },
    });

    // 冷启动物化：从最早埋点整点追平至 now 所在整点
    const refreshResult = await metricsService.refreshHourlyMetrics(now);
    expect(refreshResult.rowsWritten).toBeGreaterThan(0);

    // 幂等重跑同一小时：结果不翻倍
    await metricsService.refreshHourlyMetrics(now);

    const allMetrics = await metricsService.getAdminMetrics({ range: '7d', scope: 'ALL' }, now);
    expect(allMetrics.summary.impressions).toBe(10);
    expect(allMetrics.summary.clicks).toBe(2);
    expect(allMetrics.summary.ctr).toBe(20);
    expect(allMetrics.summary.readRate).toBe(50);
    expect(allMetrics.summary.completeRate).toBe(100);
    expect(allMetrics.summary.dismissCount).toBe(1);
    expect(allMetrics.summary.dismissRate).toBe(10);
    expect(allMetrics.summary.deltas.ctrDiff).toBe(10);

    const hotChannel = allMetrics.channels.find((c) => c.source === 'hot');
    const latestChannel = allMetrics.channels.find((c) => c.source === 'latest');
    expect(hotChannel).toMatchObject({
      configWeight: 50,
      actualShare: 20,
      impressions: 2,
      clicks: 1,
      ctr: 50,
      readRate: 100,
      completeRate: 100,
    });
    expect(latestChannel).toMatchObject({
      configWeight: 50,
      actualShare: 80,
      impressions: 8,
      clicks: 1,
      ctr: 12.5,
    });

    // 版本标记命中 2026-12-26 桶
    expect(allMetrics.versionMarkers).toHaveLength(1);
    expect(allMetrics.versionMarkers[0]).toMatchObject({
      version: 1,
      bucket: '2026-12-26',
    });

    // 顺位衰减：1-6 位有 1 次点击（50%），7-12 位有 1 次点击（50%）
    expect(allMetrics.positions[0]).toMatchObject({
      bucketKey: '1-6',
      clickShare: 50,
      hotCtr: 50,
    });
    expect(allMetrics.positions[1]).toMatchObject({
      bucketKey: '7-12',
      clickShare: 50,
      latestCtr: 50,
    });

    // 诊断规则：热度路占比 20% 远低于配置 50% -> warning；发布 v1 且 CTR 上升 -> success
    expect(allMetrics.diagnostics.some((d) => d.tone === 'warning')).toBe(true);
    expect(allMetrics.diagnostics.some((d) => d.tone === 'success')).toBe(true);

    // MANGA 分区仅包含 501（2 曝光 1 点击，0 不感兴趣）
    const mangaMetrics = await metricsService.getAdminMetrics({ range: '7d', scope: 'MANGA' }, now);
    expect(mangaMetrics.summary.impressions).toBe(2);
    expect(mangaMetrics.summary.clicks).toBe(1);
    expect(mangaMetrics.summary.dismissCount).toBe(0);
  });
});

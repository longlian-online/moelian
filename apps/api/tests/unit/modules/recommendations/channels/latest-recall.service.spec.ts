import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { LatestRecallService } from '#modules/recommendations/channels/latest-recall.service.ts';
import { RecommendationStoreService } from '#modules/recommendations/recommendation-store.service.ts';
import { createAnonSubject } from '#modules/recommendations/recommendations.constants.ts';
import type { RecallContext } from '#modules/recommendations/recommendations.constants.ts';
import { DEFAULT_RECOMMENDATION_CONFIG } from '@moelian/contracts/common';
import { ContentType, LengthType, PublishStatus, SerialStatus } from '@moelian/db';

import { createFakeRedis } from '../../../../helpers/fake-redis.ts';
import type { FakeRedisController } from '../../../../helpers/fake-redis.ts';
import { createPgliteTestDb } from '../../../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../../../helpers/pglite-db.ts';

const ENV_CONFIG = { redis: { keyPrefix: 'moelian' } } as unknown as AppConfigService;
const SUBJECT = createAnonSubject('11111111-1111-4111-8111-111111111111');

const createCtx = (overrides: Partial<RecallContext> = {}): RecallContext => ({
  config: DEFAULT_RECOMMENDATION_CONFIG,
  scope: 'ALL',
  subject: SUBJECT,
  limit: 3,
  dryRun: false,
  exclusions: new Set(),
  shortTermDedup: new Set(),
  ...overrides,
});

describe('LatestRecallService（PGlite 真实迁移回放与游标边界精度）', () => {
  let testDb: PgliteTestDb;
  let fakeRedis: FakeRedisController;
  let store: RecommendationStoreService;
  let service: LatestRecallService;

  const seedWorksWithIds = async (ids: Array<number>): Promise<void> => {
    await testDb.db.work.createMany({
      data: ids.map((id) => ({
        id,
        title: `作品 ${id}`,
        author: '作者',
        content_type: ContentType.Manga,
        length_type: LengthType.Medium,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      })),
    });
  };

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    fakeRedis = createFakeRedis();
    const logger = { warn: vi.fn<() => void>() } as unknown as AppLoggerService;
    store = new RecommendationStoreService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);
    service = new LatestRecallService(testDb.db, store);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    fakeRedis.clear();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('首次访问按 id 倒序过滤非上架/软删作品，且仅按实际消耗作品推进 head/tail', async () => {
    await seedWorksWithIds([5, 6, 7, 8, 9, 10]);
    const submitter = await testDb.db.user.create({
      data: {
        nickname: '投稿作者',
        email: 'submitter-recall@example.org',
        password_hash: 'unused-hash-placeholder',
        can_submit: true,
      },
    });
    await testDb.db.work.createMany({
      data: [
        {
          id: 11,
          title: '草稿作品',
          author: '作者',
          content_type: ContentType.Manga,
          length_type: LengthType.Short,
          serial_status: SerialStatus.Serializing,
          status: PublishStatus.Draft,
        },
        {
          id: 12,
          title: '已删作品',
          author: '作者',
          content_type: ContentType.Manga,
          length_type: LengthType.Short,
          serial_status: SerialStatus.Serializing,
          status: PublishStatus.Published,
          deleted_at: new Date(),
        },
        {
          id: 13,
          title: '读者投稿',
          author: '投稿作者',
          content_type: ContentType.Manga,
          length_type: LengthType.Short,
          serial_status: SerialStatus.Serializing,
          status: PublishStatus.Published,
          submitter_id: submitter.id,
        },
      ],
    });

    const ctx = createCtx({ limit: 2 });
    const result = await service.recall(ctx, 2);
    expect(result.candidates.map((c) => c.workId)).toEqual([10, 9, 8, 7, 6, 5]);

    await service.commitState(
      ctx,
      [
        {
          position: 1,
          workId: 10,
          recallSource: 'latest',
          intendedSource: 'latest',
          isFallback: false,
          score: null,
        },
        {
          position: 2,
          workId: 9,
          recallSource: 'latest',
          intendedSource: 'latest',
          isFallback: false,
          score: null,
        },
      ],
      result.meta,
    );

    expect(await store.getLatestCursor(SUBJECT.key, 'ALL')).toMatchObject({ head: 10, tail: 9 });
  });

  it('批量查询提前截断时精确记录扫描边界，二级兜底 recallFallback 续扫不漏同批剩余作品', async () => {
    const ids = Array.from({ length: 26 }, (_, idx) => idx + 1);
    await seedWorksWithIds(ids);

    const ctx = createCtx({
      limit: 3,
      config: {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        recall: { candidateMultiplier: 1, shortTermDedupTtlSec: 3600 },
      },
    });

    // 初次只捞 3 部（底层单批查询至少取 20 部 26..7，但必须在收集满 26, 25, 24 时将扫描边界停在 24）。
    const initial = await service.recall(ctx, 3);
    expect(initial.candidates.map((c) => c.workId)).toEqual([26, 25, 24]);

    const fallback = await service.recallFallback(ctx, 3, new Set([26, 25, 24]), initial.meta);
    expect(fallback.candidates.map((c) => c.workId)).toEqual([23, 22, 21]);
  });

  it('少量新作优先左移 head，未消费的可用新作绝不被跨路跳过；新作积压超阈值则重置队头', async () => {
    await seedWorksWithIds([6, 7, 8, 9, 10, 11, 12]);
    await store.setLatestCursor(SUBJECT.key, 'ALL', {
      head: 10,
      tail: 8,
      updatedAt: '2026-12-14T00:00:00.000Z',
    });

    const ctx = createCtx({
      limit: 3,
      config: {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        recall: { candidateMultiplier: 1, shortTermDedupTtlSec: 3600 },
      },
    });

    const firstRecall = await service.recall(ctx, 3);
    expect(firstRecall.candidates.map((c) => c.workId)).toEqual([11, 12, 7]);

    // 假设本轮混排后仅旧作 #7 由最新路下发（新作 #11、#12 未被最新路消费），head 必须保持在 10 不能误推到 12。
    await service.commitState(
      ctx,
      [
        {
          position: 1,
          workId: 7,
          recallSource: 'latest',
          intendedSource: 'latest',
          isFallback: false,
          score: null,
        },
      ],
      firstRecall.meta,
    );
    expect(await store.getLatestCursor(SUBJECT.key, 'ALL')).toMatchObject({ head: 10, tail: 7 });

    // 下一轮继续请求，#11 与 #12 依然能被正常召回并消费推进 head。
    const secondRecall = await service.recall(ctx, 2);
    expect(secondRecall.candidates.map((c) => c.workId)).toEqual([11, 12]);
    await service.commitState(
      ctx,
      secondRecall.candidates.map((c, idx) => ({
        position: idx + 1,
        workId: c.workId,
        recallSource: 'latest',
        intendedSource: 'latest',
        isFallback: false,
        score: null,
      })),
      secondRecall.meta,
    );
    expect(await store.getLatestCursor(SUBJECT.key, 'ALL')).toMatchObject({ head: 12, tail: 7 });

    // 再新增 5 部超过阈值 3 时触发重置队头。
    await seedWorksWithIds([25, 26, 27, 28, 29]);
    const resetCtx = createCtx({
      limit: 2,
      config: {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        latest: { backlogResetThreshold: 3 },
        recall: { candidateMultiplier: 1, shortTermDedupTtlSec: 3600 },
      },
    });
    const resetResult = await service.recall(resetCtx, 2);
    expect(resetResult.candidates.map((c) => c.workId)).toEqual([29, 28]);
  });

  it('tail 触底单次回卷至 head 循环补齐，且 dryRun 预览模式零游标副作用', async () => {
    await seedWorksWithIds([6, 7, 8, 9, 10]);
    await store.setLatestCursor(SUBJECT.key, 'ALL', {
      head: 10,
      tail: 7,
      updatedAt: '2026-12-14T00:00:00.000Z',
    });

    const ctx = createCtx({
      limit: 3,
      exclusions: new Set([9]),
      config: {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        recall: { candidateMultiplier: 1, shortTermDedupTtlSec: 3600 },
      },
    });

    const dryCtx = { ...ctx, dryRun: true };
    const dryRes = await service.recall(dryCtx, 3);
    await service.commitState(
      dryCtx,
      dryRes.candidates.map((c, idx) => ({
        position: idx + 1,
        workId: c.workId,
        recallSource: 'latest',
        intendedSource: 'latest',
        isFallback: false,
        score: null,
      })),
      dryRes.meta,
    );
    expect(await store.getLatestCursor(SUBJECT.key, 'ALL')).toMatchObject({ head: 10, tail: 7 });

    const realRes = await service.recall(ctx, 3);
    expect(realRes.candidates.map((c) => c.workId)).toEqual([6, 10, 8]);
    await service.commitState(
      ctx,
      realRes.candidates.map((c, idx) => ({
        position: idx + 1,
        workId: c.workId,
        recallSource: 'latest',
        intendedSource: 'latest',
        isFallback: false,
        score: null,
      })),
      realRes.meta,
    );
    expect(await store.getLatestCursor(SUBJECT.key, 'ALL')).toMatchObject({ head: 10, tail: 8 });
  });
});

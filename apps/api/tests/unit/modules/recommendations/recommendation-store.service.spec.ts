import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { RecommendationStoreService } from '#modules/recommendations/recommendation-store.service.ts';
import {
  buildRecExclusionKey,
  buildRecHotKey,
  EXCLUSION_EMPTY_SENTINEL,
} from '#modules/recommendations/recommendations.constants.ts';
import { ContentType, LengthType, PublishStatus, SerialStatus } from '@moelian/contracts/common';
import { staticDb } from '@moelian/db';

import type { FakeRedisController } from '../../../helpers/fake-redis.ts';
import { createFakeRedis } from '../../../helpers/fake-redis.ts';
import type { PgliteTestDb } from '../../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../../helpers/pglite-db.ts';

const ENV_CONFIG = { redis: { keyPrefix: 'moelian' } } as unknown as AppConfigService;

const createMockLogger = () => {
  const warn = vi.fn<(...args: Array<unknown>) => void>();
  return {
    warn,
    logger: { warn } as unknown as AppLoggerService,
  };
};

describe('RecommendationStoreService（PGlite 真实迁移回放 + Redis 降级与竞态防护）', () => {
  let testDb: PgliteTestDb;
  let fakeRedis: FakeRedisController;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    fakeRedis = createFakeRedis();
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    fakeRedis.clear();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('长期排除集采用空集哨兵防穿透，新增排除直接 DEL 缓存消除过期竞态并完整回源历史记录', async () => {
    const [w1, w2] = await Promise.all([
      testDb.db.orm.public.Work.create({
        title: '作品 A',
        author: '作者',
        content_type: ContentType.Manga,
        length_type: LengthType.Short,
        serial_status: SerialStatus.Completed,
        status: PublishStatus.Published,
      }),
      testDb.db.orm.public.Work.create({
        title: '作品 B',
        author: '作者',
        content_type: ContentType.Manga,
        length_type: LengthType.Short,
        serial_status: SerialStatus.Completed,
        status: PublishStatus.Published,
      }),
    ]);

    const { logger } = createMockLogger();
    const store = new RecommendationStoreService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);
    const subjectKey = 'a:33333333-3333-4333-8333-333333333333';
    const cacheKey = buildRecExclusionKey('moelian', subjectKey);

    const empty = await store.getLongTermExclusions(subjectKey);
    expect([...empty]).toEqual([]);
    expect(await fakeRedis.redis.smembers(cacheKey)).toEqual([EXCLUSION_EMPTY_SENTINEL]);

    await store.addLongTermExclusion(
      subjectKey,
      w1.id,
      staticDb.nativeEnums.public.RecommendationExclusionReason.members.Dismissed,
    );
    expect(fakeRedis.hasKey(cacheKey)).toBe(false);

    const afterFirst = await store.getLongTermExclusions(subjectKey);
    expect([...afterFirst]).toEqual([w1.id]);

    // 模拟缓存恰好过期后新增第 2 条排除，下一次读取必须同时包含历史 w1 与新 w2，不能产生单条残缺缓存。
    await fakeRedis.redis.del(cacheKey);
    await store.addLongTermExclusion(
      subjectKey,
      w2.id,
      staticDb.nativeEnums.public.RecommendationExclusionReason.members.Dismissed,
    );
    const afterSecond = await store.getLongTermExclusions(subjectKey);
    expect([...afterSecond].toSorted((a, b) => a - b)).toEqual(
      [w1.id, w2.id].toSorted((a, b) => a - b),
    );
  });

  it('重复调用 addLongTermExclusion 对同一 (subjectKey, workId) 原地更新 reason 且不触发唯一约束冲突', async () => {
    const work = await testDb.db.orm.public.Work.create({
      title: '重复排除回归作品',
      author: '作者',
      content_type: ContentType.Manga,
      length_type: LengthType.Short,
      serial_status: SerialStatus.Completed,
      status: PublishStatus.Published,
    });

    const { logger } = createMockLogger();
    const store = new RecommendationStoreService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);
    const subjectKey = 'a:55555555-5555-4555-8555-555555555555';
    const cacheKey = buildRecExclusionKey('moelian', subjectKey);
    const reasons = staticDb.nativeEnums.public.RecommendationExclusionReason.members;

    await store.addLongTermExclusion(subjectKey, work.id, reasons.Dismissed);
    await store.getLongTermExclusions(subjectKey);
    expect(fakeRedis.hasKey(cacheKey)).toBe(true);

    await store.addLongTermExclusion(subjectKey, work.id, reasons.Completed);
    expect(fakeRedis.hasKey(cacheKey)).toBe(false);

    const rows = await testDb.db.orm.public.RecommendationExclusion.where({
      subject_key: subjectKey,
      work_id: work.id,
    })
      .select('id', 'reason')
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.reason).toBe(reasons.Completed);
  });

  it('热榜原子 RENAME 切换、单条独立 TTL 短期去重及 Pipeline 子命令错误降级告警', async () => {
    const { logger, warn } = createMockLogger();
    const store = new RecommendationStoreService(testDb.db, fakeRedis.redis, ENV_CONFIG, logger);

    await store.replaceHotLeaderboard('ALL', [
      { workId: 11, score: 88.5 },
      { workId: 22, score: 42 },
    ]);
    expect(await store.getHotLeaderboard('ALL', 10)).toEqual([
      { workId: 11, score: 88.5 },
      { workId: 22, score: 42 },
    ]);
    expect(fakeRedis.hasKey(buildRecHotKey('moelian', 'ALL'))).toBe(true);

    await store.replaceHotLeaderboard('ALL', []);
    expect(await store.getHotLeaderboard('ALL', 10)).toEqual([]);

    const subjectKey = 'a:44444444-4444-4444-8444-444444444444';
    await store.addShortTermDedup(subjectKey, 'MANGA', [101], 60, 1_000);
    await store.addShortTermDedup(subjectKey, 'MANGA', [102], 60, 30_000);
    expect([...(await store.getShortTermDedup(subjectKey, 'MANGA', 61_000))]).toEqual([102]);

    fakeRedis.failNextPipelineStep(new Error('ERR OOM command not allowed'));
    await store.setLatestCursor(subjectKey, 'MANGA', {
      head: 50,
      tail: 40,
      updatedAt: '2026-12-16T00:00:00.000Z',
    });
    expect(warn).toHaveBeenCalledWith(
      '推荐模块 Redis 读写降级',
      expect.objectContaining({
        event: 'recommendation.redis_degraded',
        op: 'setLatestCursor',
      }),
    );
  });
});

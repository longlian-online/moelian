import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { AnalyticsMetricsService } from '#modules/analytics/analytics-metrics.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';

import { createPgliteTestDb } from '../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../helpers/pglite-db.ts';

describe('PGlite 分区表集成测试：AnalyticsEvent 跨月写入、WorkHourlyMetric 聚合与原生 SQL 查询', () => {
  let testDb: PgliteTestDb;
  let queryService: AnalyticsQueryService;
  let metricsService: AnalyticsMetricsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();

    const storage = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
    } as unknown as ObjectStorageService;
    const repository = new AnalyticsRepository(testDb.db);
    const mapper = new AnalyticsMapper(new ResourceUrlService(storage));
    queryService = new AnalyticsQueryService(testDb.db, repository, mapper);
    metricsService = new AnalyticsMetricsService(testDb.db);

    await testDb.pg.exec(`
      INSERT INTO "Resource" (id, type, key, size, status, updated_at)
      VALUES
        (1, 'Cover', 'Cover/w1.webp', 1024, 'Active', NOW()),
        (2, 'ExtractManga', 'ExtractManga/w1/c10/', 512, 'Active', NOW()),
        (3, 'ExtractManga', 'ExtractManga/w1/c11/', 512, 'Active', NOW()),
        (4, 'ExtractNovel', 'ExtractNovel/w2/c20/', 512, 'Active', NOW());

      INSERT INTO "Work" (id, title, content_type, author, description, status, serial_status, length_type, cover_id, updated_at)
      VALUES
        (1, '星月漫画', 'Manga', '作者甲', '简介一', 'Published', 'Serializing', 'Short', 1, NOW()),
        (2, '白昼小说', 'Novel', '作者乙', '简介二', 'Published', 'Completed', 'Long', NULL, NOW());

      INSERT INTO "Chapter" (id, work_id, sort_order, title, status, product_id, published_at, updated_at)
      VALUES
        (10, 1, 1, '第一话', 'Published', 2, '2026-11-30T10:00:00.000Z', NOW()),
        (11, 1, 2, '第二话', 'Published', 3, '2026-11-30T11:00:00.000Z', NOW()),
        (20, 2, 1, '第一章', 'Published', 4, '2026-11-30T12:00:00.000Z', NOW());

      -- 2026-11-30 23:30 北京时间 (UTC 15:30) 落入 AnalyticsEvent_202611
      -- 2026-12-01 00:30 北京时间 (UTC 16:30) 落入 AnalyticsEvent_202612
      INSERT INTO "AnalyticsEvent" (event_id, event_type, work_id, chapter_id, reading_attempt_id, reading_session_id, received_at, properties)
      VALUES
        ('00000000-0000-4000-8000-000000000001', 'work_detail_view', 1, NULL, NULL, NULL, '2026-11-30T15:30:00.000Z', '{}'),
        ('00000000-0000-4000-8000-000000000002', 'chapter_view', 1, 10, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '2026-11-30T15:35:00.000Z', '{}'),
        ('00000000-0000-4000-8000-000000000003', 'chapter_complete', 1, 10, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '2026-11-30T15:40:00.000Z', '{}'),
        ('00000000-0000-4000-8000-000000000004', 'chapter_view', 1, 11, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '2026-11-30T16:30:00.000Z', '{}'),
        ('00000000-0000-4000-8000-000000000005', 'moelian.work_share_click', 1, NULL, NULL, NULL, '2026-11-30T16:40:00.000Z', '{}'),
        ('00000000-0000-4000-8000-000000000006', 'moelian.novel_quote_share_click', 2, 20, NULL, NULL, '2026-11-30T16:45:00.000Z', '{}'),
        ('00000000-0000-4000-8000-000000000007', 'moelian.site_stay', NULL, NULL, NULL, NULL, '2026-11-30T15:45:00.000Z', '{"siteVisitId": "cccccccc-cccc-4ccc-8ccc-ccccccccccc1", "durationMs": 12000}'),
        ('00000000-0000-4000-8000-000000000008', 'moelian.site_stay', NULL, NULL, NULL, NULL, '2026-11-30T16:50:00.000Z', '{"siteVisitId": "cccccccc-cccc-4ccc-8ccc-ccccccccccc2", "durationMs": 28000}'),
        ('00000000-0000-4000-8000-000000000009', 'moelian.search_submit', NULL, NULL, NULL, NULL, '2026-11-30T16:55:00.000Z', '{"keyword": "星月"}');
    `);
  }, 30_000);

  afterAll(async () => {
    await testDb.close();
  });

  it('跨月分区表按北京时间切分总览、热搜词、完读率、排行，并实时输出作品与章节计数', async () => {
    const partitions = await testDb.pg.query<{ partition_name: string; cnt: number }>(`
      SELECT tableoid::regclass::text AS partition_name, count(*)::integer AS cnt
      FROM "AnalyticsEvent"
      GROUP BY 1
      ORDER BY 1
    `);
    expect(partitions.rows).toEqual([
      { partition_name: '"AnalyticsEvent_202611"', cnt: 4 },
      { partition_name: '"AnalyticsEvent_202612"', cnt: 5 },
    ]);

    const overview = await queryService.getOverview({
      start: '2026-11-30',
      end: '2026-12-01',
    });
    expect(overview.overview).toEqual({
      detailViews: 1,
      chapterViews: 2,
      completions: 1,
      attempts: 2,
      completedAttempts: 1,
      completionRate: 0.5,
      shareClicks: 1,
      quoteClicks: 1,
      averageStayMs: 20_000,
    });
    expect(overview.hotKeywords).toEqual([{ keyword: '星月', count: 1 }]);
    expect(overview.classificationCount).toBe(0);
    expect(overview.trend).toHaveLength(2);
    expect(overview.trend[0]).toMatchObject({
      date: '2026-11-30',
      detailViews: 1,
      chapterViews: 1,
      completions: 1,
      completionRate: 1,
      averageStayMs: 12_000,
    });
    expect(overview.trend[1]).toMatchObject({
      date: '2026-12-01',
      chapterViews: 1,
      shareClicks: 1,
      quoteClicks: 1,
      completionRate: 0,
      averageStayMs: 28_000,
    });

    const worksRank = await queryService.getWorks({
      start: '2026-11-30',
      end: '2026-12-01',
      sort: 'chapterViews',
      order: 'desc',
    });
    expect(worksRank.total).toBe(2);
    expect(worksRank.items[0]).toMatchObject({
      id: 1,
      title: '星月漫画',
      contentType: 'Manga',
      coverUrl: 'https://cdn.example.com/Cover/w1.webp',
      chapterViews: 2,
      completionRate: 0.5,
      shareClicks: 1,
    });
    expect(worksRank.items[1]).toMatchObject({
      id: 2,
      title: '白昼小说',
      contentType: 'Novel',
      coverUrl: null,
      quoteClicks: 1,
    });

    const workChapters = await queryService.getWorkChapters(
      { start: '2026-11-30', end: '2026-12-01', sort: 'completionRate', order: 'desc' },
      1,
    );
    expect(workChapters.total).toBe(2);
    expect(workChapters.items[0]).toMatchObject({
      id: 10,
      sortOrder: 1,
      title: '第一话',
      chapterViews: 1,
      completions: 1,
      completionRate: 1,
    });
    expect(workChapters.items[1]).toMatchObject({
      id: 11,
      sortOrder: 2,
      title: '第二话',
      chapterViews: 1,
      completions: 0,
      completionRate: 0,
    });

    // 未汇总小时表前，workVisitCounts 与 rankWorkIdsByMetrics 即应跨月分区实时对齐 chapterVisitCounts
    const workVisits = await queryService.workVisitCounts([1, 2]);
    expect(workVisits.get(1)).toEqual({ viewCount: 1, chapterViewCount: 2 });
    expect(workVisits.get(2)).toEqual({ viewCount: 0, chapterViewCount: 0 });

    const ranked = await queryService.rankWorkIdsByMetrics({
      candidateIds: [1, 2],
      metric: 'chapterViewCount',
      order: 'desc',
      skip: 0,
      take: 10,
    });
    expect(ranked.ids).toEqual([1, 2]);
    expect(ranked.visits.get(1)).toEqual({ viewCount: 1, chapterViewCount: 2 });
    expect(ranked.visits.get(2)).toEqual({ viewCount: 0, chapterViewCount: 0 });

    const chapterVisits = await queryService.chapterVisitCounts([10, 11]);
    expect(chapterVisits.get(10)).toBe(1);
    expect(chapterVisits.get(11)).toBe(1);

    await metricsService.refreshHourlyMetrics(new Date('2026-11-30T16:05:00.000Z'));
    await metricsService.refreshHourlyMetrics(new Date('2026-11-30T17:05:00.000Z'));
    const hourlyRows = await testDb.db.workHourlyMetric.findMany({
      where: { work_id: 1 },
      orderBy: { stat_hour: 'asc' },
    });
    expect(hourlyRows).toMatchObject([
      { detail_views: 1n, chapter_views: 1n, chapter_completions: 1n },
      { detail_views: 0n, chapter_views: 1n, chapter_completions: 0n },
    ]);
  });
});

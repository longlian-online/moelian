import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { AnalyticsIngestService } from '#modules/analytics/analytics-ingest.service.ts';
import { AnalyticsMetricsService } from '#modules/analytics/analytics-metrics.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import {
  ContentType,
  LengthType,
  PublishStatus,
  ReaderClassificationScene,
  ResourceStatus,
  ResourceType,
  SerialStatus,
} from '@moelian/db';

import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('AnalyticsIngestService, AnalyticsMetricsService & AnalyticsQueryService', () => {
  let testDb: PgliteTestDb;
  let ingestService: AnalyticsIngestService;
  let metricsService: AnalyticsMetricsService;
  let queryService: AnalyticsQueryService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const storage = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
    } as unknown as ObjectStorageService;

    const repository = new AnalyticsRepository(testDb.db);
    const mapper = new AnalyticsMapper(new ResourceUrlService(storage));
    ingestService = new AnalyticsIngestService(testDb.db);
    metricsService = new AnalyticsMetricsService(testDb.db);
    queryService = new AnalyticsQueryService(testDb.db, repository, mapper);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('埋点写入按 eventId 幂等，支持分享正式 workId/chapterId 落列并校验已发布作品章节', async () => {
    const product = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/a1/c1/',
        size: 512n,
        status: ResourceStatus.Active,
      },
    });
    const work = await testDb.db.work.create({
      data: {
        title: '埋点测试漫画',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      },
    });
    const chapter = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 1,
        title: '第一话',
        status: PublishStatus.Published,
        product_id: product.id,
        published_at: new Date('2026-11-30T10:00:00.000Z'),
      },
    });
    const receivedAt = new Date('2026-11-30T15:30:00.000Z');

    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: '11111111-1111-4111-8111-111111111111',
        eventCode: 'moelian.search_submit',
        properties: { keyword: '百合' },
      },
      receivedAt,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: '11111111-1111-4111-8111-111111111111',
        eventCode: 'moelian.search_submit',
        properties: { keyword: '百合' },
      },
      receivedAt,
    );
    expect(await testDb.db.analyticsEvent.count()).toBe(1);

    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: '66666666-6666-4666-8666-666666666666',
        eventCode: 'moelian.novel_quote_share_click',
        workId: work.id,
        chapterId: chapter.id,
      },
      receivedAt,
    );
    const shareStored = await testDb.db.analyticsEvent.findFirst({
      where: { event_id: '66666666-6666-4666-8666-666666666666' },
    });
    expect(shareStored).toMatchObject({
      event_type: 'moelian.novel_quote_share_click',
      work_id: work.id,
      chapter_id: chapter.id,
    });

    await expect(
      ingestService.recordEvent(
        {
          kind: 'detail',
          eventId: '22222222-2222-4222-8222-222222222222',
          id: 999_999,
        },
        receivedAt,
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });

    await ingestService.recordEvent(
      {
        kind: 'chapter_complete',
        eventId: '33333333-3333-4333-8333-333333333333',
        id: chapter.id,
        readingAttemptId: '44444444-4444-4444-8444-444444444444',
        readingSessionId: '55555555-5555-4555-8555-555555555555',
      },
      receivedAt,
    );
    expect(
      await testDb.db.analyticsEvent.findFirst({
        where: { event_id: '33333333-3333-4333-8333-333333333333' },
      }),
    ).toMatchObject({
      event_type: 'chapter_complete',
      work_id: work.id,
      chapter_id: chapter.id,
    });
  });

  it('总览支持 lengthType、hotKeywords、classificationCount、pulse、单作无 averageStayMs 趋势及实时累计计数', async () => {
    const cover = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/w1.webp',
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    const prod1 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/m1/c1/',
        size: 512n,
        status: ResourceStatus.Active,
      },
    });
    const prodDraft = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/m1/c2/',
        size: 512n,
        status: ResourceStatus.Active,
      },
    });

    const manga = await testDb.db.work.create({
      data: {
        title: '测试漫画',
        content_type: ContentType.Manga,
        author: '甲',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        cover_id: cover.id,
      },
    });
    const novel = await testDb.db.work.create({
      data: {
        title: '测试长篇小说',
        content_type: ContentType.Novel,
        author: '乙',
        description: '简介',
        length_type: LengthType.Long,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      },
    });
    const ch1 = await testDb.db.chapter.create({
      data: {
        work_id: manga.id,
        sort_order: 1,
        title: '第一话',
        status: PublishStatus.Published,
        product_id: prod1.id,
        published_at: new Date('2026-11-30T09:00:00.000Z'),
      },
    });
    await testDb.db.chapter.create({
      data: {
        work_id: manga.id,
        sort_order: 2,
        title: '待发草稿第二话',
        status: PublishStatus.Draft,
        product_id: prodDraft.id,
      },
    });
    await testDb.db.chapter.create({
      data: {
        work_id: novel.id,
        sort_order: 1,
        title: '无产物草稿',
        status: PublishStatus.Draft,
        product_id: null,
      },
    });

    const day1 = new Date('2026-11-30T10:15:00.000Z');
    const day3 = new Date('2026-12-02T10:00:00.000Z');
    const visit1 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
    const visit2 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';

    await ingestService.recordEvent({ kind: 'detail', eventId: randomUUID(), id: manga.id }, day1);
    await ingestService.recordEvent(
      {
        kind: 'chapter',
        eventId: randomUUID(),
        id: ch1.id,
        readingAttemptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        readingSessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
      },
      day1,
    );
    await ingestService.recordEvent(
      {
        kind: 'chapter_complete',
        eventId: randomUUID(),
        id: ch1.id,
        readingAttemptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        readingSessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
      },
      new Date(day1.getTime() + 5000),
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.site_stay',
        properties: { siteVisitId: visit1, durationMs: 3000 },
      },
      day1,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.site_stay',
        properties: { siteVisitId: visit2, durationMs: 5000 },
      },
      day3,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.search_submit',
        properties: { keyword: 'Yuri' },
      },
      day1,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.search_submit',
        properties: { keyword: '  yuri  ' },
      },
      day3,
    );
    await testDb.db.readerClassificationSubmission.create({
      data: {
        work_id: manga.id,
        chapter_id: ch1.id,
        scene: ReaderClassificationScene.FirstChapter,
        request_id: randomUUID(),
        created_at: day1,
      },
    });

    const dashboard = await queryService.getOverview({
      start: '2026-11-30',
      end: '2026-12-02',
      lengthType: LengthType.Short,
    });
    expect(dashboard.overview.detailViews).toBe(1);
    expect(dashboard.overview.averageStayMs).toBe(4000);
    expect(dashboard.classificationCount).toBe(1);
    expect(dashboard.hotKeywords).toEqual([{ keyword: 'Yuri', count: 2 }]);
    expect(dashboard.trend.map((day) => day.date)).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
    ]);

    const pulse = await queryService.getPulse();
    expect(pulse).toEqual({
      readyDraftChapterCount: 1,
      worksWithReadyDraftCount: 1,
    });

    const works = await queryService.getWorks({
      start: '2026-11-30',
      end: '2026-12-02',
      lengthType: LengthType.Short,
    });
    expect(works.total).toBe(1);
    expect(works.items[0]).toMatchObject({
      id: manga.id,
      lengthType: LengthType.Short,
      coverUrl: 'https://cdn.example.com/Cover/w1.webp',
    });

    const workDetail = await queryService.getWorkDetail(
      { start: '2026-11-30', end: '2026-12-02' },
      manga.id,
    );
    expect(workDetail.work.lengthType).toBe(LengthType.Short);
    expect(workDetail.trend[0]).not.toHaveProperty('averageStayMs');

    const workChapters = await queryService.getWorkChapters(
      { start: '2026-11-30', end: '2026-12-02' },
      manga.id,
    );
    expect(workChapters.items.map((item) => item.sortOrder)).toEqual([1, 2]);

    // 未触发小时汇总时，workVisitCounts 已直接从 AnalyticsEvent 实时统计且与 chapterVisitCounts 一致
    expect(await testDb.db.workHourlyMetric.count()).toBe(0);
    const workVisits = await queryService.workVisitCounts([manga.id, novel.id]);
    expect(workVisits.get(manga.id)).toEqual({ viewCount: 1, chapterViewCount: 1 });
    expect(workVisits.get(novel.id)).toEqual({ viewCount: 0, chapterViewCount: 0 });
    expect((await queryService.chapterVisitCounts([ch1.id])).get(ch1.id)).toBe(1);

    const refreshed = await metricsService.refreshHourlyMetrics(
      new Date('2026-11-30T11:05:00.000Z'),
    );
    expect(refreshed.workCount).toBe(1);
    const hourlyRow = await testDb.db.workHourlyMetric.findUnique({
      where: {
        stat_hour_work_id: {
          stat_hour: new Date('2026-11-30T10:00:00.000Z'),
          work_id: manga.id,
        },
      },
    });
    expect(hourlyRow).toMatchObject({
      detail_views: 1n,
      chapter_views: 1n,
      chapter_completions: 1n,
    });
  });

  it('周/日/小时三层聚合与未结束当前小时实时尾部拼接查询结果与全量原始扫描完全等价', async () => {
    const prod = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractNovel,
        key: 'ExtractNovel/n1/c1/',
        size: 512n,
        status: ResourceStatus.Active,
      },
    });
    const novel = await testDb.db.work.create({
      data: {
        title: '周日小时混合验证小说',
        content_type: ContentType.Novel,
        author: '丙',
        description: '简介',
        length_type: LengthType.Long,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      },
    });
    const ch1 = await testDb.db.chapter.create({
      data: {
        work_id: novel.id,
        sort_order: 1,
        title: '第一章',
        status: PublishStatus.Published,
        product_id: prod.id,
        published_at: new Date('2026-11-30T00:00:00.000Z'),
      },
    });

    // 覆盖完整周（2026-11-30..2026-12-06）+ 独立自然日（2026-12-07）+ 当日已完成小时（12-08 01:00Z）+ 实时尾部（12-08 02:20Z）
    const weekTime = new Date('2026-12-02T04:10:00.000Z');
    const dayTime = new Date('2026-12-07T03:10:00.000Z');
    const hourTime = new Date('2026-12-08T01:15:00.000Z');
    const tailTime = new Date('2026-12-08T02:20:00.000Z');
    const crossDayVisit = randomUUID();
    const todayVisit = randomUUID();
    const attemptWeek = randomUUID();
    const attemptTail = randomUUID();
    const session = randomUUID();

    await ingestService.recordEvent(
      { kind: 'detail', eventId: randomUUID(), id: novel.id },
      weekTime,
    );
    await ingestService.recordEvent(
      {
        kind: 'chapter',
        eventId: randomUUID(),
        id: ch1.id,
        readingAttemptId: attemptWeek,
        readingSessionId: session,
      },
      weekTime,
    );
    await ingestService.recordEvent(
      {
        kind: 'chapter_complete',
        eventId: randomUUID(),
        id: ch1.id,
        readingAttemptId: attemptWeek,
        readingSessionId: session,
      },
      new Date(weekTime.getTime() + 20_000),
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.novel_quote_share_click',
        workId: novel.id,
        chapterId: ch1.id,
      },
      dayTime,
    );
    await ingestService.recordEvent(
      { kind: 'detail', eventId: randomUUID(), id: novel.id },
      hourTime,
    );
    await ingestService.recordEvent(
      {
        kind: 'chapter',
        eventId: randomUUID(),
        id: ch1.id,
        readingAttemptId: attemptTail,
        readingSessionId: session,
      },
      tailTime,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.site_stay',
        properties: { siteVisitId: crossDayVisit, durationMs: 10_000 },
      },
      weekTime,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.site_stay',
        properties: { siteVisitId: crossDayVisit, durationMs: 20_000 },
      },
      dayTime,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.site_stay',
        properties: { siteVisitId: todayVisit, durationMs: 14_000 },
      },
      hourTime,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.site_stay',
        properties: { siteVisitId: todayVisit, durationMs: 6000 },
      },
      tailTime,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.search_submit',
        properties: { keyword: 'Moonlight' },
      },
      weekTime,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: randomUUID(),
        eventCode: 'moelian.search_submit',
        properties: { keyword: 'moonlight' },
      },
      tailTime,
    );

    const range = { start: '2026-11-30', end: '2026-12-08' };
    const rawBaseline = {
      overview: await queryService.getOverview(range),
      works: await queryService.getWorks(range),
      detail: await queryService.getWorkDetail(range, novel.id),
      chapters: await queryService.getWorkChapters(range, novel.id),
      workVisits: await queryService.workVisitCounts([novel.id]),
      ranked: await queryService.rankWorkIdsByMetrics({
        candidateIds: [novel.id],
        metric: 'chapterViewCount',
        order: 'desc',
        skip: 0,
        take: 10,
      }),
      chapterVisits: await queryService.chapterVisitCounts([ch1.id]),
    };

    // 依次生成周桶（11-30..12-06）、日桶（12-07）与当日已完成小时桶（12-08 00:00+08..09:00+08），保留 02:00Z 实时尾部
    await metricsService.refreshWeeklyMetrics(new Date('2026-12-06T16:15:00.000Z'));
    await metricsService.refreshDailyMetrics(new Date('2026-12-07T16:10:00.000Z'));
    for (
      let h = new Date('2026-12-07T17:05:00.000Z').getTime();
      h <= new Date('2026-12-08T02:05:00.000Z').getTime();
      h += 60 * 60 * 1000
    ) {
      await metricsService.refreshHourlyMetrics(new Date(h));
    }

    // 删除已归档时段（< 2026-12-08T02:00Z）的全部原始事件，证明历史窗口完全命中预聚合表而非回扫原始分区
    await testDb.db.analyticsEvent.deleteMany({
      where: { received_at: { lt: new Date('2026-12-08T02:00:00.000Z') } },
    });

    expect(await queryService.getOverview(range)).toEqual(rawBaseline.overview);
    expect(await queryService.getWorks(range)).toEqual(rawBaseline.works);
    expect(await queryService.getWorkDetail(range, novel.id)).toEqual(rawBaseline.detail);
    expect(await queryService.getWorkChapters(range, novel.id)).toEqual(rawBaseline.chapters);
    expect(await queryService.workVisitCounts([novel.id])).toEqual(rawBaseline.workVisits);
    expect(
      await queryService.rankWorkIdsByMetrics({
        candidateIds: [novel.id],
        metric: 'chapterViewCount',
        order: 'desc',
        skip: 0,
        take: 10,
      }),
    ).toEqual(rawBaseline.ranked);
    expect(await queryService.chapterVisitCounts([ch1.id])).toEqual(rawBaseline.chapterVisits);
  });
});

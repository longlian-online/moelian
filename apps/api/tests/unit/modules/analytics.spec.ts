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
} from '@moelian/contracts/common';
import { all } from '@moelian/db';

import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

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
    metricsService = new AnalyticsMetricsService(testDb.db, repository);
    queryService = new AnalyticsQueryService(testDb.db, repository, mapper);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('埋点写入按 eventId 幂等，支持分享正式 workId/chapterId 落列并校验已发布作品章节', async () => {
    const product = await testDb.db.orm.public.Resource.create({
      type: ResourceType.ExtractManga,
      key: 'ExtractManga/a1/c1/',
      size: 512n,
      status: ResourceStatus.Active,
    });
    const work = await testDb.db.orm.public.Work.create({
      title: '埋点测试漫画',
      content_type: ContentType.Manga,
      author: '作者',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Published,
    });
    const chapter = await testDb.db.orm.public.Chapter.create({
      work_id: work.id,
      sort_order: 1,
      title: '第一话',
      status: PublishStatus.Published,
      product_id: product.id,
      published_at: new Date('2026-11-30T10:00:00.000Z'),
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
    expect(
      (await testDb.db.orm.public.AnalyticsEvent.aggregate((a) => ({ count: a.count() }))).count,
    ).toBe(1);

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
    const shareStored = await testDb.db.orm.public.AnalyticsEvent.where({
      event_id: '66666666-6666-4666-8666-666666666666',
    }).first();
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
      await testDb.db.orm.public.AnalyticsEvent.where({
        event_id: '33333333-3333-4333-8333-333333333333',
      }).first(),
    ).toMatchObject({
      event_type: 'chapter_complete',
      work_id: work.id,
      chapter_id: chapter.id,
    });
  });

  it('批量埋点写入支持批内去重、跨批查重、批量落库及未发布实体静默跳过', async () => {
    const product = await testDb.db.orm.public.Resource.create({
      type: ResourceType.ExtractManga,
      key: 'ExtractManga/batch/c1/',
      size: 512n,
      status: ResourceStatus.Active,
    });
    const publishedWork = await testDb.db.orm.public.Work.create({
      title: '批量埋点已发布作品',
      content_type: ContentType.Manga,
      author: '作者',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Published,
    });
    const draftWork = await testDb.db.orm.public.Work.create({
      title: '批量埋点草稿作品',
      content_type: ContentType.Manga,
      author: '作者',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Draft,
    });
    const publishedChapter = await testDb.db.orm.public.Chapter.create({
      work_id: publishedWork.id,
      sort_order: 1,
      title: '第一话',
      status: PublishStatus.Published,
      product_id: product.id,
      published_at: new Date('2026-11-30T10:00:00.000Z'),
    });

    const receivedAt = new Date('2026-11-30T15:35:00.000Z');
    const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const dupId = '10000000-0000-4000-8000-000000000001';
    const clickId = '10000000-0000-4000-8000-000000000002';
    const detailId = '10000000-0000-4000-8000-000000000003';
    const chapterId = '10000000-0000-4000-8000-000000000004';
    const draftDetailId = '10000000-0000-4000-8000-000000000005';
    const missingChapterEventId = '10000000-0000-4000-8000-000000000006';

    // 先写入一条历史事件，验证跨批查重会跳过
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: dupId,
        eventCode: 'moelian.rec_impression',
        workId: publishedWork.id,
        properties: { requestId, recallSource: 'hot', position: 1 },
      },
      receivedAt,
    );

    await ingestService.recordEvents(
      [
        // 1. 库中已存在 -> 跨批去重跳过
        {
          kind: 'custom',
          eventId: dupId,
          eventCode: 'moelian.rec_impression',
          workId: publishedWork.id,
          properties: { requestId, recallSource: 'hot', position: 1 },
        },
        // 2. 批内重复两次 -> 仅保留首次
        {
          kind: 'custom',
          eventId: clickId,
          eventCode: 'moelian.rec_click',
          workId: publishedWork.id,
          properties: { requestId, recallSource: 'hot', position: 1 },
        },
        {
          kind: 'custom',
          eventId: clickId,
          eventCode: 'moelian.rec_click',
          workId: publishedWork.id,
          properties: { requestId, recallSource: 'latest', position: 9 },
        },
        // 3. 合法已发布作品详情 + 归因透传
        {
          kind: 'detail',
          eventId: detailId,
          id: publishedWork.id,
          attribution: { requestId, recallSource: 'hot', position: 1 },
        },
        // 4. 合法已发布章节进入
        {
          kind: 'chapter',
          eventId: chapterId,
          id: publishedChapter.id,
          readingAttemptId: '20000000-0000-4000-8000-000000000001',
          readingSessionId: '20000000-0000-4000-8000-000000000002',
        },
        // 5. 草稿作品详情 -> 静默跳过，不影响整批写入
        {
          kind: 'detail',
          eventId: draftDetailId,
          id: draftWork.id,
        },
        // 6. 不存在章节 -> 静默跳过
        {
          kind: 'chapter',
          eventId: missingChapterEventId,
          id: 999_999,
        },
      ],
      receivedAt,
    );

    const stored = await testDb.db.orm.public.AnalyticsEvent.orderBy((e) => e.event_id.asc()).all();
    expect(stored.map((row) => row.event_id)).toEqual([dupId, clickId, detailId, chapterId]);
    expect(stored[1]?.properties).toEqual({
      requestId,
      recallSource: 'hot',
      position: 1,
    });
    expect(stored[2]).toMatchObject({
      event_type: 'work_detail_view',
      work_id: publishedWork.id,
      chapter_id: null,
      properties: { attribution: { requestId, recallSource: 'hot', position: 1 } },
    });
    expect(stored[3]).toMatchObject({
      event_type: 'chapter_view',
      work_id: publishedWork.id,
      chapter_id: publishedChapter.id,
    });

    // 全量重复批次再次提交应幂等无新增
    await ingestService.recordEvents(
      [
        {
          kind: 'custom',
          eventId: dupId,
          eventCode: 'moelian.rec_impression',
          workId: publishedWork.id,
          properties: { requestId, recallSource: 'hot', position: 1 },
        },
        {
          kind: 'custom',
          eventId: clickId,
          eventCode: 'moelian.rec_click',
          workId: publishedWork.id,
          properties: { requestId, recallSource: 'hot', position: 1 },
        },
      ],
      receivedAt,
    );
    expect(
      (await testDb.db.orm.public.AnalyticsEvent.aggregate((a) => ({ count: a.count() }))).count,
    ).toBe(4);
  });

  it('总览支持 lengthType、hotKeywords、classificationCount、pulse、单作趋势及预聚合累计计数', async () => {
    const cover = await testDb.db.orm.public.Resource.create({
      type: ResourceType.Cover,
      key: 'Cover/w1.webp',
      size: 1024n,
      status: ResourceStatus.Active,
    });
    const prod1 = await testDb.db.orm.public.Resource.create({
      type: ResourceType.ExtractManga,
      key: 'ExtractManga/m1/c1/',
      size: 512n,
      status: ResourceStatus.Active,
    });
    const prodDraft = await testDb.db.orm.public.Resource.create({
      type: ResourceType.ExtractManga,
      key: 'ExtractManga/m1/c2/',
      size: 512n,
      status: ResourceStatus.Active,
    });

    const manga = await testDb.db.orm.public.Work.create({
      title: '测试漫画',
      content_type: ContentType.Manga,
      author: '甲',
      description: '简介',
      length_type: LengthType.Short,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Published,
      cover_id: cover.id,
    });
    const novel = await testDb.db.orm.public.Work.create({
      title: '测试长篇小说',
      content_type: ContentType.Novel,
      author: '乙',
      description: '简介',
      length_type: LengthType.Long,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Published,
    });
    const ch1 = await testDb.db.orm.public.Chapter.create({
      work_id: manga.id,
      sort_order: 1,
      title: '第一话',
      status: PublishStatus.Published,
      product_id: prod1.id,
      published_at: new Date('2026-11-30T09:00:00.000Z'),
    });
    await testDb.db.orm.public.Chapter.create({
      work_id: manga.id,
      sort_order: 2,
      title: '待发草稿第二话',
      status: PublishStatus.Draft,
      product_id: prodDraft.id,
    });
    await testDb.db.orm.public.Chapter.create({
      work_id: novel.id,
      sort_order: 1,
      title: '无产物草稿',
      status: PublishStatus.Draft,
      product_id: null,
    });

    const day1 = new Date('2026-11-30T10:15:00.000Z');
    const day3 = new Date('2026-12-02T10:00:00.000Z');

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
    await testDb.db.orm.public.ReaderClassificationSubmission.create({
      work_id: manga.id,
      chapter_id: ch1.id,
      scene: ReaderClassificationScene.FirstChapter,
      request_id: randomUUID(),
      created_at: day1,
    });

    // 未触发小时预聚合前，查询层不回扫原始事件表（T+1 小时最终一致）
    expect(
      (await testDb.db.orm.public.WorkHourlyMetric.aggregate((a) => ({ count: a.count() }))).count,
    ).toBe(0);
    expect((await queryService.workVisitCounts([manga.id])).get(manga.id)).toEqual({
      viewCount: 0,
      chapterViewCount: 0,
    });

    // 触发小时预聚合，按连续水位一次性追平 day1..day3 全部已完成整点小时
    const refreshed = await metricsService.refreshHourlyMetrics(
      new Date('2026-12-02T11:05:00.000Z'),
    );
    expect(refreshed.workCount).toBe(0);
    const hourlyRow = await testDb.db.orm.public.WorkHourlyMetric.where({
      stat_hour: new Date('2026-11-30T10:00:00.000Z'),
      work_id: manga.id,
    }).first();
    expect(hourlyRow).toMatchObject({
      detail_views: 1n,
      chapter_views: 1n,
      chapter_completions: 1n,
    });

    const dashboard = await queryService.getOverview({
      start: '2026-11-30',
      end: '2026-12-02',
      lengthType: LengthType.Short,
    });
    expect(dashboard.overview.detailViews).toBe(1);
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

    const workChapters = await queryService.getWorkChapters(
      { start: '2026-11-30', end: '2026-12-02' },
      manga.id,
    );
    expect(workChapters.items.map((item) => item.sortOrder)).toEqual([1, 2]);

    const workVisits = await queryService.workVisitCounts([manga.id, novel.id]);
    expect(workVisits.get(manga.id)).toEqual({ viewCount: 1, chapterViewCount: 1 });
    expect(workVisits.get(novel.id)).toEqual({ viewCount: 0, chapterViewCount: 0 });
    expect((await queryService.chapterVisitCounts([ch1.id])).get(ch1.id)).toBe(1);
  });

  it('周/日/小时三层纯预聚合查询在清空原始明细表后仍保持完整精度，且隔离未归档当前小时', async () => {
    const prod = await testDb.db.orm.public.Resource.create({
      type: ResourceType.ExtractNovel,
      key: 'ExtractNovel/n1/c1/',
      size: 512n,
      status: ResourceStatus.Active,
    });
    const novel = await testDb.db.orm.public.Work.create({
      title: '周日小时混合验证小说',
      content_type: ContentType.Novel,
      author: '丙',
      description: '简介',
      length_type: LengthType.Long,
      serial_status: SerialStatus.Serializing,
      status: PublishStatus.Published,
    });
    const ch1 = await testDb.db.orm.public.Chapter.create({
      work_id: novel.id,
      sort_order: 1,
      title: '第一章',
      status: PublishStatus.Published,
      product_id: prod.id,
      published_at: new Date('2026-11-30T00:00:00.000Z'),
    });

    // 覆盖完整周（2026-11-30..2026-12-06）+ 独立自然日（2026-12-07）+ 当日已完成小时（12-08 01:00Z）+ 实时尾部（12-08 02:20Z）
    const weekTime = new Date('2026-12-02T04:10:00.000Z');
    const dayTime = new Date('2026-12-07T03:10:00.000Z');
    const hourTime = new Date('2026-12-08T01:15:00.000Z');
    const tailTime = new Date('2026-12-08T02:20:00.000Z');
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
    const subWeekRange = { start: '2026-12-01', end: '2026-12-08' };

    // 先仅按小时聚合全量窗口作为精确基线（包含 02:00Z 小时）
    await metricsService.refreshHourlyMetrics(new Date('2026-12-08T03:05:00.000Z'));
    const hourlyBaseline = {
      overview: await queryService.getOverview(range),
      subWeekOverview: await queryService.getOverview(subWeekRange),
      works: await queryService.getWorks(range),
      subWeekWorks: await queryService.getWorks(subWeekRange),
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

    // 清空预聚合表，模拟真实生产按周（11-30..12-06）+ 日（12-07）+ 当日已完成小时（截至 02:00Z，未含 02:20Z）推进
    await testDb.db.orm.public.AnalyticsWorkMetric.where(all()).deleteAndCount();
    await testDb.db.orm.public.AnalyticsKeywordMetric.where(all()).deleteAndCount();
    await testDb.db.orm.public.WorkHourlyMetric.where(all()).deleteAndCount();

    await metricsService.refreshWeeklyMetrics(new Date('2026-12-06T16:15:00.000Z'));
    await metricsService.refreshDailyMetrics(new Date('2026-12-07T16:10:00.000Z'));
    await metricsService.refreshHourlyMetrics(new Date('2026-12-08T02:05:00.000Z'));

    // 02:20Z 当前未完成小时事件在 03:05 小时聚合前不提前计入看板
    const beforeTailOverview = await queryService.getOverview(range);
    expect(beforeTailOverview.overview.chapterViews).toBe(1);
    expect(beforeTailOverview.hotKeywords).toEqual([{ keyword: 'Moonlight', count: 1 }]);

    // 03:05 小时聚合归档 02:00Z 小时后，三层数据同时保留并清空全部原始 AnalyticsEvent 行
    await metricsService.refreshHourlyMetrics(new Date('2026-12-08T03:05:00.000Z'));
    const { AnalyticsGranularity } = testDb.db.nativeEnums.public;
    expect(
      (
        await testDb.db.orm.public.AnalyticsWorkMetric.where({
          granularity: AnalyticsGranularity.members.Hour,
        }).aggregate((a) => ({ count: a.count() }))
      ).count,
    ).toBeGreaterThan(0);
    expect(
      (
        await testDb.db.orm.public.AnalyticsWorkMetric.where({
          granularity: AnalyticsGranularity.members.Day,
        }).aggregate((a) => ({ count: a.count() }))
      ).count,
    ).toBeGreaterThan(0);
    expect(
      (
        await testDb.db.orm.public.AnalyticsWorkMetric.where({
          granularity: AnalyticsGranularity.members.Week,
        }).aggregate((a) => ({ count: a.count() }))
      ).count,
    ).toBeGreaterThan(0);
    await testDb.db.orm.public.AnalyticsEvent.where(all()).deleteAndCount();

    expect(await queryService.getOverview(range)).toEqual(hourlyBaseline.overview);
    expect(await queryService.getOverview(subWeekRange)).toEqual(hourlyBaseline.subWeekOverview);
    expect(await queryService.getWorks(range)).toEqual(hourlyBaseline.works);
    expect(await queryService.getWorks(subWeekRange)).toEqual(hourlyBaseline.subWeekWorks);
    expect(await queryService.getWorkDetail(range, novel.id)).toEqual(hourlyBaseline.detail);
    expect(await queryService.getWorkChapters(range, novel.id)).toEqual(hourlyBaseline.chapters);
    expect(await queryService.workVisitCounts([novel.id])).toEqual(hourlyBaseline.workVisits);
    expect(
      await queryService.rankWorkIdsByMetrics({
        candidateIds: [novel.id],
        metric: 'chapterViewCount',
        order: 'desc',
        skip: 0,
        take: 10,
      }),
    ).toEqual(hourlyBaseline.ranked);
    expect(await queryService.chapterVisitCounts([ch1.id])).toEqual(hourlyBaseline.chapterVisits);
  });
});

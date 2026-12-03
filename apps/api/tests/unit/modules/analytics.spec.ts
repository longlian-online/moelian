import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ResourceType } from '@moelian/contracts/common';
import { ContentType, LengthType, SerialStatus, Status } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import { AnalyticsIngestService } from '../../../src/modules/analytics/analytics-ingest.service.ts';
import { AnalyticsQueryService } from '../../../src/modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '../../../src/modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '../../../src/modules/analytics/analytics.repository.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('AnalyticsIngestService & AnalyticsQueryService（PGlite 真实分区表行为测试）', () => {
  let testDb: PgliteTestDb;
  let ingestService: AnalyticsIngestService;
  let queryService: AnalyticsQueryService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const cos = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
    } as unknown as CosService;

    const repository = new AnalyticsRepository(testDb.db);
    const mapper = new AnalyticsMapper(new ResourceUrlService(cos));
    ingestService = new AnalyticsIngestService(testDb.db);
    queryService = new AnalyticsQueryService(testDb.db, repository, mapper);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('埋点写入按 eventId 幂等，校验已发布作品/章节存在性并落入分区表', async () => {
    const work = await testDb.db.work.create({
      data: {
        biz_no: 'biz-a1',
        title: '埋点测试漫画',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
      },
    });
    const chapter = await testDb.db.chapter.create({
      data: {
        biz_no: 'biz-ch1',
        work_id: work.id,
        no: 1,
        priority: 10,
        title: '第一话',
        content_type: ContentType.Manga,
        status: Status.Enable,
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

    const stored = await testDb.db.analyticsEvent.findFirst({
      where: { event_id: '33333333-3333-4333-8333-333333333333' },
    });
    expect(stored).toMatchObject({
      event_type: 'chapter_complete',
      work_id: work.id,
      chapter_id: chapter.id,
    });
  });

  it('总览按北京时间补零趋势、按 visitId 合并平均停留时长，并正确返回作品排行与累计浏览量', async () => {
    const cover = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/w1.webp',
        name: 'w1',
        ext: 'webp',
        size: 1024,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const manga = await testDb.db.work.create({
      data: {
        biz_no: 'biz-w1',
        title: '测试漫画',
        content_type: ContentType.Manga,
        author: '甲',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
        cover_id: cover.id,
      },
    });
    const novel = await testDb.db.work.create({
      data: {
        biz_no: 'biz-w2',
        title: '测试小说',
        content_type: ContentType.Novel,
        author: '乙',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
      },
    });
    const ch1 = await testDb.db.chapter.create({
      data: {
        biz_no: 'biz-c1',
        work_id: manga.id,
        no: 1,
        priority: 1,
        title: '第一话',
        content_type: ContentType.Manga,
        status: Status.Enable,
      },
    });

    const day1 = new Date('2026-11-30T10:00:00.000Z');
    const day3 = new Date('2026-12-02T10:00:00.000Z');
    const visit1 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
    const visit2 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';

    await ingestService.recordEvent(
      { kind: 'detail', eventId: '00000000-0000-4000-8000-000000000101', id: manga.id },
      day1,
    );
    await ingestService.recordEvent(
      {
        kind: 'chapter',
        eventId: '00000000-0000-4000-8000-000000000102',
        id: ch1.id,
        readingAttemptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        readingSessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
      },
      day1,
    );
    await ingestService.recordEvent(
      {
        kind: 'chapter_complete',
        eventId: '00000000-0000-4000-8000-000000000103',
        id: ch1.id,
        readingAttemptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        readingSessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
      },
      new Date(day1.getTime() + 5000),
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: '00000000-0000-4000-8000-000000000104',
        eventCode: 'moelian.site_stay',
        properties: { siteVisitId: visit1, durationMs: 1000 },
      },
      day1,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: '00000000-0000-4000-8000-000000000105',
        eventCode: 'moelian.site_stay',
        properties: { siteVisitId: visit1, durationMs: 2000 },
      },
      day1,
    );
    await ingestService.recordEvent(
      {
        kind: 'custom',
        eventId: '00000000-0000-4000-8000-000000000106',
        eventCode: 'moelian.site_stay',
        properties: { siteVisitId: visit2, durationMs: 5000 },
      },
      day3,
    );

    const dashboard = await queryService.getOverview({
      start: '2026-11-30',
      end: '2026-12-02',
    });
    expect(dashboard.overview).toEqual({
      detailViews: 1,
      chapterViews: 1,
      completions: 1,
      attempts: 1,
      completedAttempts: 1,
      completionRate: 1,
      shareClicks: 0,
      quoteClicks: 0,
      averageStayMs: 4000,
    });
    expect(dashboard.trend.map((day) => day.date)).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
    ]);
    expect(dashboard.trend[1]?.detailViews).toBe(0);
    expect(dashboard.trend[1]?.completionRate).toBeNull();
    expect(dashboard.trend[1]?.averageStayMs).toBeNull();

    const works = await queryService.getWorks({ start: '2026-11-30', end: '2026-12-02' });
    expect(works.total).toBe(2);
    expect(works.items[0]).toMatchObject({
      id: manga.id,
      coverUrl: 'https://cdn.example.com/Cover/w1.webp',
      chapterViews: 1,
    });
    expect(works.items[1]).toMatchObject({
      id: novel.id,
      coverUrl: null,
    });

    const workVisits = await queryService.workVisitCounts([manga.id, novel.id]);
    expect(workVisits.get(manga.id)).toEqual({ viewCount: 1, chapterViewCount: 1 });
    expect(workVisits.get(novel.id)).toEqual({ viewCount: 0, chapterViewCount: 0 });

    const chapterVisits = await queryService.chapterVisitCounts([ch1.id]);
    expect(chapterVisits.get(ch1.id)).toBe(1);

    await expect(
      queryService.getWorkDetail({ start: '2026-11-30', end: '2026-12-02' }, 999_999),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});

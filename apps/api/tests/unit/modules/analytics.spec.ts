import { describe, expect, it, vi } from 'vitest';

import { ContentType } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import { AnalyticsIngestService } from '../../../src/modules/analytics/analytics-ingest.service.ts';
import { AnalyticsQueryService } from '../../../src/modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '../../../src/modules/analytics/analytics.mapper.ts';
import type {
  AnalyticsRepository,
  ChapterRankRow,
  DailyMetricRow,
  StayRow,
  WorkRankRow,
} from '../../../src/modules/analytics/analytics.repository.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';

const createAnalyticsHarness = () => {
  const repository = {
    existsEventById: vi.fn<(eventId: string) => Promise<boolean>>(),
    insertEvent: vi.fn<() => Promise<void>>(),
    findEnabledWorkId: vi.fn<(id: number) => Promise<number | null>>(),
    findEnabledChapter: vi.fn<(id: number) => Promise<{ id: number; work_id: number } | null>>(),
    findWorkForAnalytics:
      vi.fn<() => Promise<{ id: number; title: string; content_type: ContentType } | null>>(),
    countWorks: vi.fn<() => Promise<number>>(),
    countChapters: vi.fn<() => Promise<number>>(),
    queryDailyMetricRows: vi.fn<() => Promise<Array<DailyMetricRow>>>(),
    queryWorkRankPage: vi.fn<() => Promise<Array<WorkRankRow>>>(),
    queryChapterRankPage: vi.fn<() => Promise<Array<ChapterRankRow>>>(),
    queryStayRows: vi.fn<() => Promise<Array<StayRow>>>(),
    cumulativeWorkVisits:
      vi.fn<() => Promise<Map<number, { viewCount: number; chapterViewCount: number }>>>(),
    cumulativeChapterVisits: vi.fn<() => Promise<Map<number, number>>>(),
  };

  const cos = {
    getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
  } as unknown as CosService;

  const mapper = new AnalyticsMapper(new ResourceUrlService(cos));
  const ingestService = new AnalyticsIngestService(repository as unknown as AnalyticsRepository);
  const queryService = new AnalyticsQueryService(
    repository as unknown as AnalyticsRepository,
    mapper,
  );

  return { ingestService, queryService, repository };
};

describe('AnalyticsIngestService & AnalyticsQueryService', () => {
  it('埋点写入按 eventId 幂等，并校验已发布作品/章节存在性', async () => {
    const { ingestService, repository } = createAnalyticsHarness();
    repository.existsEventById.mockResolvedValueOnce(true);

    await ingestService.recordEvent({
      kind: 'custom',
      eventId: '11111111-1111-4111-8111-111111111111',
      eventCode: 'moelian.search_submit',
      properties: { keyword: '百合' },
    });
    expect(repository.insertEvent).not.toHaveBeenCalled();

    repository.existsEventById.mockResolvedValueOnce(false);
    repository.findEnabledWorkId.mockResolvedValueOnce(null);
    await expect(
      ingestService.recordEvent({
        kind: 'detail',
        eventId: '22222222-2222-4222-8222-222222222222',
        id: 404,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });

    repository.existsEventById.mockResolvedValueOnce(false);
    repository.findEnabledChapter.mockResolvedValueOnce({ id: 12, work_id: 7 });
    repository.insertEvent.mockResolvedValueOnce();
    await ingestService.recordEvent({
      kind: 'chapter_complete',
      eventId: '33333333-3333-4333-8333-333333333333',
      id: 12,
      readingAttemptId: '44444444-4444-4444-8444-444444444444',
      readingSessionId: '55555555-5555-4555-8555-555555555555',
    });
    expect(repository.insertEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'chapter_complete',
        workId: 7,
        chapterId: 12,
      }),
      expect.any(Date),
    );
  });

  it('总览按北京时间补零趋势、正确聚合完读率与按 visitId 合并后的平均停留时长', async () => {
    const { queryService, repository } = createAnalyticsHarness();
    repository.queryDailyMetricRows.mockResolvedValue([
      {
        date: '2026-11-30',
        detailViews: 10,
        chapterViews: 20,
        completions: 5,
        attempts: 4,
        completedAttempts: 2,
        shareClicks: 1,
        quoteClicks: 0,
      },
      {
        date: '2026-12-02',
        detailViews: 5,
        chapterViews: 10,
        completions: 3,
        attempts: 4,
        completedAttempts: 4,
        shareClicks: 2,
        quoteClicks: 3,
      },
    ]);
    repository.queryStayRows.mockResolvedValue([
      { date: '2026-11-30', visitId: 'v1', durationMs: 1000 },
      { date: '2026-11-30', visitId: 'v1', durationMs: 2000 },
      { date: '2026-12-02', visitId: 'v2', durationMs: 5000 },
    ]);

    const dashboard = await queryService.getOverview({
      start: '2026-11-30',
      end: '2026-12-02',
    });

    expect(dashboard.overview).toEqual({
      detailViews: 15,
      chapterViews: 30,
      completions: 8,
      attempts: 8,
      completedAttempts: 6,
      completionRate: 0.75,
      shareClicks: 3,
      quoteClicks: 3,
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
  });

  it('作品排行拼装封面 URL，不存在的作品详情抛出 NOT_FOUND', async () => {
    const { queryService, repository } = createAnalyticsHarness();
    repository.queryWorkRankPage.mockResolvedValue([
      {
        id: 1,
        title: '测试漫画',
        contentType: ContentType.Manga,
        coverKey: 'Cover/w1.webp',
        detailViews: 5,
        chapterViews: 12,
        completions: 3,
        attempts: 4,
        completedAttempts: 3,
        completionRate: 0.75,
        shareClicks: 1,
        quoteClicks: 0,
      },
      {
        id: 2,
        title: '测试小说',
        contentType: ContentType.Novel,
        coverKey: null,
        detailViews: 2,
        chapterViews: 0,
        completions: 0,
        attempts: 0,
        completedAttempts: 0,
        completionRate: null,
        shareClicks: 0,
        quoteClicks: 2,
      },
    ]);
    repository.countWorks.mockResolvedValue(2);

    const works = await queryService.getWorks({ start: '2026-11-30', end: '2026-12-01' });
    expect(works.total).toBe(2);
    expect(works.items[0]?.coverUrl).toBe('https://cdn.example.com/Cover/w1.webp');
    expect(works.items[1]?.coverUrl).toBeNull();

    repository.findWorkForAnalytics.mockResolvedValue(null);
    repository.queryDailyMetricRows.mockResolvedValue([]);
    await expect(
      queryService.getWorkDetail({ start: '2026-11-30', end: '2026-12-01' }, 999),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});

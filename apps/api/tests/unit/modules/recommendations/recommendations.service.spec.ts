import { describe, expect, it, vi } from 'vitest';

import { HotRecallService } from '#modules/recommendations/channels/hot-recall.service.ts';
import { LatestRecallService } from '#modules/recommendations/channels/latest-recall.service.ts';
import type { RecommendationConfigService } from '#modules/recommendations/recommendation-config.service.ts';
import type { RecommendationStoreService } from '#modules/recommendations/recommendation-store.service.ts';
import { RecommendationsMapper } from '#modules/recommendations/recommendations.mapper.ts';
import type { RecommendationsRepository } from '#modules/recommendations/recommendations.repository.ts';
import { RecommendationsService } from '#modules/recommendations/recommendations.service.ts';
import type { WorksService } from '#modules/works/works.service.ts';
import { DEFAULT_RECOMMENDATION_CONFIG } from '@moelian/contracts/common';
import type { PublicWorkSummary } from '@moelian/contracts/public';
import type { DbClient } from '@moelian/db';

const makeWorkSummary = (id: number): PublicWorkSummary => ({
  id,
  title: `作品 ${id}`,
  coverUrl: null,
  author: '测试作者',
  group: null,
  contentType: 'Manga',
  lengthType: 'Medium',
  serialStatus: 'Serializing',
  description: '',
  tags: [],
  publishedChapterCount: 3,
  lastChapterSortOrder: 3,
  lastChapterPublishedAt: '2026-12-14T00:00:00.000Z',
});

describe('RecommendationsService', () => {
  it('双路混排、热榜短期已推回写与只读沙盒预览零副作用', async () => {
    const db = {
      work: {
        findFirst: vi.fn<(args: { where: { id: number } }) => Promise<{ id: number }>>(
          async ({ where }) => ({ id: where.id }),
        ),
      },
    } as unknown as DbClient;

    const addShortTermDedup = vi.fn<(...args: Array<unknown>) => Promise<void>>(async () => {});
    const setLatestCursor = vi.fn<(...args: Array<unknown>) => Promise<void>>(async () => {});

    const store = {
      getLongTermExclusions: vi.fn<() => Promise<Set<number>>>(async () => new Set<number>([100])),
      getShortTermDedup: vi.fn<() => Promise<Set<number>>>(async () => new Set<number>([101])),
      getHotLeaderboard: vi.fn<() => Promise<Array<{ workId: number; score: number }>>>(
        async () => [
          { workId: 100, score: 120 },
          { workId: 101, score: 110 },
          { workId: 102, score: 100 },
          { workId: 103, score: 90 },
        ],
      ),
      getLatestCursor: vi.fn<() => Promise<null>>(async () => null),
      setLatestCursor,
      addShortTermDedup,
      addLongTermExclusion: vi.fn<() => Promise<void>>(async () => {}),
    } as unknown as RecommendationStoreService;

    const repo = {
      listPublishedIdsDesc: vi.fn<() => Promise<Array<number>>>(async () => [
        205, 204, 203, 202, 201,
      ]),
      listPublishedIdsAscAfter: vi.fn<() => Promise<Array<number>>>(async () => []),
      countNewPublishedWorksCapped: vi.fn<() => Promise<number>>(async () => 0),
    } as unknown as RecommendationsRepository;

    const configService = {
      getActiveConfig: vi.fn<
        () => Promise<{ version: number; config: typeof DEFAULT_RECOMMENDATION_CONFIG }>
      >(async () => ({
        version: 1,
        config: {
          ...DEFAULT_RECOMMENDATION_CONFIG,
          weights: { latest: 50, hot: 50 },
        },
      })),
    } as unknown as RecommendationConfigService;

    const worksService = {
      listPublicSummariesByIds: vi.fn<
        (ids: Array<number>) => Promise<Map<number, PublicWorkSummary>>
      >(async (ids) => {
        const map = new Map<number, PublicWorkSummary>();
        for (const id of ids) map.set(id, makeWorkSummary(id));
        return map;
      }),
    } as unknown as WorksService;

    const hotRecall = new HotRecallService(store);
    const latestRecall = new LatestRecallService(repo, store);
    const service = new RecommendationsService(
      db,
      [hotRecall, latestRecall],
      configService,
      store,
      worksService,
      new RecommendationsMapper(),
    );

    const visitorId = '22222222-2222-4222-8222-222222222222';
    const feed = await service.getPublicFeed({ limit: 4, visitorId });

    expect(feed.items.map((item) => item.work.id)).toEqual([102, 205, 103, 204]);
    expect(feed.items.map((item) => item.recallSource)).toEqual(['hot', 'latest', 'hot', 'latest']);
    expect(addShortTermDedup).toHaveBeenCalledWith(
      `a:${visitorId}`,
      'ALL',
      [102, 205, 103, 204],
      DEFAULT_RECOMMENDATION_CONFIG.recall.shortTermDedupTtlSec,
    );
    expect(setLatestCursor).toHaveBeenCalledTimes(1);

    addShortTermDedup.mockClear();
    setLatestCursor.mockClear();

    const preview = await service.previewFeed({
      draftConfig: {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        weights: { latest: 100, hot: 0 },
      },
      limit: 4,
      subjectMode: 'visitor_id',
      visitorId,
    });

    expect(preview.live.sourceCounts).toEqual({ latest: 2, hot: 2, interest: 0 });
    expect(preview.draft.sourceCounts).toEqual({ latest: 4, hot: 0, interest: 0 });
    expect(addShortTermDedup).not.toHaveBeenCalled();
    expect(setLatestCursor).not.toHaveBeenCalled();
  });
});

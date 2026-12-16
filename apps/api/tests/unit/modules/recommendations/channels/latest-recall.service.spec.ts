import { describe, expect, it, vi } from 'vitest';

import { LatestRecallService } from '#modules/recommendations/channels/latest-recall.service.ts';
import type { RecommendationStoreService } from '#modules/recommendations/recommendation-store.service.ts';
import { createAnonSubject } from '#modules/recommendations/recommendations.constants.ts';
import type {
  LatestCursorState,
  RecallContext,
} from '#modules/recommendations/recommendations.constants.ts';
import type { RecommendationsRepository } from '#modules/recommendations/recommendations.repository.ts';
import { DEFAULT_RECOMMENDATION_CONFIG } from '@moelian/contracts/common';

const createCtx = (overrides: Partial<RecallContext> = {}): RecallContext => ({
  config: DEFAULT_RECOMMENDATION_CONFIG,
  scope: 'ALL',
  subject: createAnonSubject('11111111-1111-4111-8111-111111111111'),
  limit: 3,
  dryRun: false,
  exclusions: new Set(),
  shortTermDedup: new Set(),
  ...overrides,
});

const createInMemoryRepo = (allIdsDesc: Array<number>): RecommendationsRepository => {
  const sortedDesc = [...allIdsDesc].toSorted((a, b) => b - a);
  const sortedAsc = [...allIdsDesc].toSorted((a, b) => a - b);

  return {
    listPublishedIdsDesc: vi.fn<
      (opts: { ltId?: number; lteId?: number; limit: number }) => Promise<Array<number>>
    >(async ({ ltId, lteId, limit }) =>
      sortedDesc
        .filter((id) => (ltId === undefined || id < ltId) && (lteId === undefined || id <= lteId))
        .slice(0, limit),
    ),
    listPublishedIdsAscAfter: vi.fn<
      (opts: { gtId: number; limit: number }) => Promise<Array<number>>
    >(async ({ gtId, limit }) => sortedAsc.filter((id) => id > gtId).slice(0, limit)),
    countNewPublishedWorksCapped: vi.fn<(opts: { gtId: number; cap: number }) => Promise<number>>(
      async ({ gtId, cap }) => sortedAsc.filter((id) => id > gtId).slice(0, cap).length,
    ),
  } as unknown as RecommendationsRepository;
};

const createMockStore = (initialCursor: LatestCursorState | null = null) => {
  let cursor = initialCursor;
  const getLatestCursor = vi.fn<() => Promise<LatestCursorState | null>>(async () => cursor);
  const setLatestCursor = vi.fn<
    (sub: string, scope: string, next: LatestCursorState) => Promise<void>
  >(async (_sub, _scope, next) => {
    cursor = next;
  });

  const store = {
    getLatestCursor,
    setLatestCursor,
  } as unknown as RecommendationStoreService;

  return { store, setLatestCursor, getCursor: () => cursor };
};

describe('LatestRecallService', () => {
  it('首次访问按 id 倒序初始化，且仅按实际消耗作品推进 head/tail（未下发候选不消耗游标）', async () => {
    const repo = createInMemoryRepo([10, 9, 8, 7, 6, 5]);
    const { store, getCursor } = createMockStore(null);
    const service = new LatestRecallService(repo, store);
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

    expect(getCursor()).toMatchObject({ head: 10, tail: 9 });
  });

  it('存在少量新作时优先左移 head，不足再右移 tail 补齐', async () => {
    const repo = createInMemoryRepo([12, 11, 10, 9, 8, 7, 6]);
    const { store, getCursor } = createMockStore({
      head: 10,
      tail: 8,
      updatedAt: '2026-12-14T00:00:00.000Z',
    });
    const service = new LatestRecallService(repo, store);
    const ctx = createCtx({
      limit: 3,
      config: {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        recall: { candidateMultiplier: 1, shortTermDedupTtlSec: 3600 },
      },
    });

    const result = await service.recall(ctx, 3);
    expect(result.candidates.map((c) => c.workId)).toEqual([11, 12, 7]);

    await service.commitState(
      ctx,
      result.candidates.map((c, idx) => ({
        position: idx + 1,
        workId: c.workId,
        recallSource: 'latest',
        intendedSource: 'latest',
        isFallback: false,
        score: null,
      })),
      result.meta,
    );

    expect(getCursor()).toMatchObject({ head: 12, tail: 7 });
  });

  it('新作积压超过重置阈值时直接重置到队头', async () => {
    const repo = createInMemoryRepo([30, 29, 28, 27, 26, 25, 10, 9, 8]);
    const { store, getCursor } = createMockStore({
      head: 10,
      tail: 8,
      updatedAt: '2026-12-14T00:00:00.000Z',
    });
    const service = new LatestRecallService(repo, store);
    const ctx = createCtx({
      limit: 2,
      config: {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        latest: { backlogResetThreshold: 3 },
        recall: { candidateMultiplier: 1, shortTermDedupTtlSec: 3600 },
      },
    });

    const result = await service.recall(ctx, 2);
    expect(result.candidates.map((c) => c.workId)).toEqual([30, 29]);

    await service.commitState(
      ctx,
      result.candidates.map((c, idx) => ({
        position: idx + 1,
        workId: c.workId,
        recallSource: 'latest',
        intendedSource: 'latest',
        isFallback: false,
        score: null,
      })),
      result.meta,
    );
    expect(getCursor()).toMatchObject({ head: 30, tail: 29 });
  });

  it('tail 触底时单次回卷至 head 循环补齐，且内存过滤长期排除集不拼 NOT IN', async () => {
    const repo = createInMemoryRepo([10, 9, 8, 7, 6]);
    const { store, getCursor } = createMockStore({
      head: 10,
      tail: 7,
      updatedAt: '2026-12-14T00:00:00.000Z',
    });
    const service = new LatestRecallService(repo, store);
    const ctx = createCtx({
      limit: 3,
      exclusions: new Set([9]),
      config: {
        ...DEFAULT_RECOMMENDATION_CONFIG,
        recall: { candidateMultiplier: 1, shortTermDedupTtlSec: 3600 },
      },
    });

    const result = await service.recall(ctx, 3);
    expect(result.candidates.map((c) => c.workId)).toEqual([6, 10, 8]);

    await service.commitState(
      ctx,
      result.candidates.map((c, idx) => ({
        position: idx + 1,
        workId: c.workId,
        recallSource: 'latest',
        intendedSource: 'latest',
        isFallback: false,
        score: null,
      })),
      result.meta,
    );
    expect(getCursor()).toMatchObject({ head: 10, tail: 8 });
  });

  it('dryRun 预览模式绝不推进游标', async () => {
    const repo = createInMemoryRepo([10, 9, 8]);
    const { store, setLatestCursor } = createMockStore(null);
    const service = new LatestRecallService(repo, store);
    const ctx = createCtx({ dryRun: true, limit: 2 });

    const result = await service.recall(ctx, 2);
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
      ],
      result.meta,
    );

    expect(setLatestCursor).not.toHaveBeenCalled();
  });
});

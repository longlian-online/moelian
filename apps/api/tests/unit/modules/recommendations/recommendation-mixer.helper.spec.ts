import { describe, expect, it } from 'vitest';

import {
  applyFallbackFill,
  buildInterleavedSlots,
  mixCandidates,
} from '#modules/recommendations/recommendation-mixer.helper.ts';
import type { RecallCandidate } from '#modules/recommendations/recommendations.constants.ts';
import type { RecallSource } from '@moelian/contracts/common';

describe('recommendation-mixer.helper', () => {
  it('双路 60:40 与未来三路 50:30:20 均按平滑加权穿插生成均匀槽位', () => {
    const dualSlots = buildInterleavedSlots(
      [
        { source: 'latest', weight: 60 },
        { source: 'hot', weight: 40 },
      ],
      10,
    );
    expect(dualSlots.filter((s) => s === 'latest')).toHaveLength(6);
    expect(dualSlots.filter((s) => s === 'hot')).toHaveLength(4);

    const tripleSlots = buildInterleavedSlots(
      [
        { source: 'interest', weight: 50 },
        { source: 'hot', weight: 30 },
        { source: 'latest', weight: 20 },
      ],
      10,
    );
    expect(tripleSlots.filter((s) => s === 'interest')).toHaveLength(5);
    expect(tripleSlots.filter((s) => s === 'hot')).toHaveLength(3);
    expect(tripleSlots.filter((s) => s === 'latest')).toHaveLength(2);
  });

  it('跨路去重保留首次命中位置，热度路缺口由最新路兜底并标注 isFallback', () => {
    const candidateMap = new Map<RecallSource, Array<RecallCandidate>>([
      [
        'hot',
        [
          { workId: 100, source: 'hot', score: 99 },
          { workId: 101, source: 'hot', score: 88 },
        ],
      ],
      [
        'latest',
        [
          { workId: 100, source: 'latest' },
          { workId: 201, source: 'latest' },
          { workId: 202, source: 'latest' },
          { workId: 203, source: 'latest' },
          { workId: 204, source: 'latest' },
        ],
      ],
    ]);

    const mixed = mixCandidates({
      limit: 5,
      channelWeights: [
        { source: 'hot', weight: 60 },
        { source: 'latest', weight: 40 },
      ],
      candidateMap,
      fallbackSource: 'latest',
    });

    expect(mixed.missingFallbackSlots).toEqual([]);
    expect(mixed.items.map((item) => item.workId)).toEqual([100, 201, 101, 202, 203]);
    expect(new Set(mixed.items.map((item) => item.workId)).size).toBe(5);

    const fallbackItems = mixed.items.filter((item) => item.isFallback);
    expect(fallbackItems).toHaveLength(1);
    expect(fallbackItems[0]).toMatchObject({
      workId: 203,
      intendedSource: 'hot',
      recallSource: 'latest',
      isFallback: true,
    });
  });

  it('applyFallbackFill 在兜底池不足时按原槽位填入二次拉回候选并规整顺位', () => {
    const candidateMap = new Map<RecallSource, Array<RecallCandidate>>([
      ['hot', [{ workId: 10, source: 'hot', score: 50 }]],
      ['latest', [{ workId: 20, source: 'latest' }]],
    ]);

    const mixed = mixCandidates({
      limit: 4,
      channelWeights: [
        { source: 'hot', weight: 50 },
        { source: 'latest', weight: 50 },
      ],
      candidateMap,
      fallbackSource: 'latest',
    });

    expect(mixed.missingFallbackSlots).toHaveLength(2);
    const filled = applyFallbackFill(
      mixed,
      [
        { workId: 10, source: 'latest' },
        { workId: 30, source: 'latest' },
        { workId: 40, source: 'latest' },
      ],
      'latest',
    );

    expect(filled.map((item) => item.workId)).toEqual([10, 20, 30, 40]);
    expect(filled.map((item) => item.position)).toEqual([1, 2, 3, 4]);
  });
});

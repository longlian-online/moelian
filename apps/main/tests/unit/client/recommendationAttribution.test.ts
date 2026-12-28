import { describe, expect, it } from 'vitest';

import {
  buildRecommendationImpressionKey,
  getWorkRecommendationAttribution,
  RECOMMENDATION_ATTRIBUTION_TTL_MS,
  setWorkRecommendationAttribution,
} from '~/lib/recommendations/attribution';

describe('recommendationAttribution 内存归因上下文', () => {
  const sampleAttribution = {
    requestId: '0195c146-7a2b-7c3d-8e4f-5a6b7c8d9e0f',
    recallSource: 'hot' as const,
    position: 2,
  };

  it('在有效期内可按 workId 命中归因，过期后自动失效', () => {
    const now = 1_700_000_000_000;
    const store = setWorkRecommendationAttribution({}, 42, sampleAttribution, now);

    expect(getWorkRecommendationAttribution(store, 42, now + 10_000)).toEqual(sampleAttribution);
    expect(
      getWorkRecommendationAttribution(store, 42, now + RECOMMENDATION_ATTRIBUTION_TTL_MS + 1),
    ).toBeUndefined();
  });

  it('超出容量上限时按记录时间淘汰最旧条目', () => {
    let store = {};
    const baseTime = 1_700_000_000_000;
    for (let id = 1; id <= 55; id += 1) {
      store = setWorkRecommendationAttribution(
        store,
        id,
        { ...sampleAttribution, position: id },
        baseTime + id * 1000,
      );
    }

    expect(Object.keys(store)).toHaveLength(50);
    expect(getWorkRecommendationAttribution(store, 1, baseTime + 60_000)).toBeUndefined();
    expect(getWorkRecommendationAttribution(store, 55, baseTime + 60_000)?.position).toBe(55);
  });

  it('生成按 requestId 与 workId 唯一的曝光去重键', () => {
    expect(buildRecommendationImpressionKey(sampleAttribution.requestId, 18)).toBe(
      `${sampleAttribution.requestId}:18`,
    );
  });
});

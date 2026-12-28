import type { RecommendationAttribution } from '@moelian/contracts/common';

interface StoredRecommendationAttribution {
  attribution: RecommendationAttribution;
  recordedAt: number;
}

export type RecommendationAttributionMap = Record<number, StoredRecommendationAttribution>;

export const RECOMMENDATION_ATTRIBUTION_TTL_MS = 30 * 60 * 1000;
const MAX_STORED_ATTRIBUTIONS = 50;

const pruneExpiredRecommendationAttributions = (
  store: RecommendationAttributionMap,
  now = Date.now(),
): RecommendationAttributionMap => {
  const freshEntries: Array<[number, StoredRecommendationAttribution]> = [];
  for (const [rawWorkId, entry] of Object.entries(store)) {
    const workId = Number(rawWorkId);
    if (!Number.isInteger(workId) || workId <= 0) continue;
    if (now - entry.recordedAt > RECOMMENDATION_ATTRIBUTION_TTL_MS) continue;
    freshEntries.push([workId, entry]);
  }
  freshEntries.sort((a, b) => b[1].recordedAt - a[1].recordedAt);
  const next: RecommendationAttributionMap = {};
  for (const [workId, entry] of freshEntries.slice(0, MAX_STORED_ATTRIBUTIONS)) {
    next[workId] = entry;
  }
  return next;
};

export const setWorkRecommendationAttribution = (
  store: RecommendationAttributionMap,
  workId: number,
  attribution: RecommendationAttribution,
  now = Date.now(),
): RecommendationAttributionMap => {
  const pruned = pruneExpiredRecommendationAttributions(store, now);
  return pruneExpiredRecommendationAttributions(
    {
      ...pruned,
      [workId]: { attribution, recordedAt: now },
    },
    now,
  );
};

export const getWorkRecommendationAttribution = (
  store: RecommendationAttributionMap,
  workId: number,
  now = Date.now(),
): RecommendationAttribution | undefined => {
  const entry = store[workId];
  if (!entry) return undefined;
  if (now - entry.recordedAt > RECOMMENDATION_ATTRIBUTION_TTL_MS) {
    return undefined;
  }
  return entry.attribution;
};

export const buildRecommendationImpressionKey = (requestId: string, workId: number): string =>
  `${requestId}:${workId}`;

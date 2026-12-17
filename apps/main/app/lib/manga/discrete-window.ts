import type { MangaPreloadPolicy } from './preload-policy';
import type { PreloadTarget } from './preload-scheduler';

const getSpreadPageIndices = (
  spreadIndex: number,
  totalPages: number,
  direction: 1 | -1 = 1,
): Array<number> => {
  const first = spreadIndex * 2;
  if (first < 0 || first >= totalPages) return [];
  const second = first + 1;
  if (second >= totalPages) return [first];
  // 顺读时人眼先看 first（LTR 在左、RTL 在右），回翻时先看靠近来向的 second。
  return direction === 1 ? [first, second] : [second, first];
};

export const buildSinglePagePreloadTargets = (options: {
  currentIndex: number;
  totalPages: number;
  direction: 1 | -1;
  policy: MangaPreloadPolicy;
}): Array<PreloadTarget> => {
  const { currentIndex, totalPages, direction, policy } = options;
  if (totalPages <= 0) return [];

  const clamped = Math.min(Math.max(0, Math.floor(currentIndex)), totalPages - 1);
  const targets: Array<PreloadTarget> = [{ index: clamped, priority: 'high', shouldDecode: true }];

  for (let step = 1; step <= policy.singleLookaheadPages; step += 1) {
    const index = clamped + direction * step;
    if (index < 0 || index >= totalPages) break;
    targets.push({
      index,
      priority: 'auto',
      shouldDecode: step <= policy.decodeAheadPages,
    });
  }

  for (let step = 1; step <= policy.singleLookbehindPages; step += 1) {
    const index = clamped - direction * step;
    if (index < 0 || index >= totalPages) break;
    targets.push({
      index,
      priority: 'low',
      shouldDecode: step === 1,
    });
  }

  return targets;
};

export const buildDoublePagePreloadTargets = (options: {
  currentSpreadIndex: number;
  totalPages: number;
  direction: 1 | -1;
  policy: MangaPreloadPolicy;
}): Array<PreloadTarget> => {
  const { currentSpreadIndex, totalPages, direction, policy } = options;
  if (totalPages <= 0) return [];

  const totalSpreads = Math.ceil(totalPages / 2);
  const clamped = Math.min(Math.max(0, Math.floor(currentSpreadIndex)), totalSpreads - 1);
  const targets: Array<PreloadTarget> = [];

  for (const index of getSpreadPageIndices(clamped, totalPages, direction)) {
    targets.push({ index, priority: 'high', shouldDecode: true });
  }

  for (let step = 1; step <= policy.doubleLookaheadSpreads; step += 1) {
    const spreadIndex = clamped + direction * step;
    if (spreadIndex < 0 || spreadIndex >= totalSpreads) break;
    for (const index of getSpreadPageIndices(spreadIndex, totalPages, direction)) {
      targets.push({
        index,
        priority: 'auto',
        shouldDecode: step <= policy.decodeAheadSpreads,
      });
    }
  }

  for (let step = 1; step <= policy.doubleLookbehindSpreads; step += 1) {
    const spreadIndex = clamped - direction * step;
    if (spreadIndex < 0 || spreadIndex >= totalSpreads) break;
    for (const index of getSpreadPageIndices(spreadIndex, totalPages, direction)) {
      targets.push({
        index,
        priority: 'low',
        shouldDecode: step === 1,
      });
    }
  }

  return targets;
};

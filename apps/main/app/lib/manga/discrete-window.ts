import type { ReaderPreloadPolicy, ReadingDirection } from '~/lib/reader/preload-policy';
import type { PreloadTarget } from '~/lib/reader/preload-scheduler';

const getSpreadPageIndices = (
  spreadIndex: number,
  totalPages: number,
  direction: ReadingDirection = 1,
): Array<number> => {
  const first = spreadIndex * 2;
  if (first < 0 || first >= totalPages) return [];
  const second = first + 1;
  if (second >= totalPages) return [first];
  // 顺读时人眼先看 first（LTR 在左、RTL 在右），回翻时先看靠近来向的 second。
  return direction === 1 ? [first, second] : [second, first];
};

const buildUnitPreloadTargets = (options: {
  currentUnit: number;
  totalUnits: number;
  direction: ReadingDirection;
  lookaheadUnits: number;
  lookbehindUnits: number;
  decodeAheadUnits: number;
  resolveUnitPages: (unitIndex: number) => Array<number>;
}): Array<PreloadTarget> => {
  const {
    currentUnit,
    totalUnits,
    direction,
    lookaheadUnits,
    lookbehindUnits,
    decodeAheadUnits,
    resolveUnitPages,
  } = options;
  if (totalUnits <= 0) return [];

  const clamped = Math.min(Math.max(0, Math.floor(currentUnit)), totalUnits - 1);
  const targets: Array<PreloadTarget> = [];

  for (const index of resolveUnitPages(clamped)) {
    targets.push({ index, priority: 'high', shouldDecode: true });
  }

  for (let step = 1; step <= lookaheadUnits; step += 1) {
    const unitIndex = clamped + direction * step;
    if (unitIndex < 0 || unitIndex >= totalUnits) break;
    for (const index of resolveUnitPages(unitIndex)) {
      targets.push({
        index,
        priority: 'auto',
        shouldDecode: step <= decodeAheadUnits,
      });
    }
  }

  for (let step = 1; step <= lookbehindUnits; step += 1) {
    const unitIndex = clamped - direction * step;
    if (unitIndex < 0 || unitIndex >= totalUnits) break;
    for (const index of resolveUnitPages(unitIndex)) {
      targets.push({
        index,
        priority: 'low',
        shouldDecode: step === 1,
      });
    }
  }

  return targets;
};

export const buildCenteredMountedIndices = (
  center: number,
  total: number,
  radius = 1,
): Set<number> => {
  const result = new Set<number>();
  if (total <= 0) return result;
  for (let offset = -radius; offset <= radius; offset += 1) {
    const candidate = center + offset;
    if (candidate >= 0 && candidate < total) {
      result.add(candidate);
    }
  }
  return result;
};

export const buildSinglePagePreloadTargets = (options: {
  currentIndex: number;
  totalPages: number;
  direction: ReadingDirection;
  policy: ReaderPreloadPolicy;
}): Array<PreloadTarget> =>
  buildUnitPreloadTargets({
    currentUnit: options.currentIndex,
    totalUnits: options.totalPages,
    direction: options.direction,
    lookaheadUnits: options.policy.singleLookaheadPages,
    lookbehindUnits: options.policy.singleLookbehindPages,
    decodeAheadUnits: options.policy.decodeAheadPages,
    resolveUnitPages: (unitIndex) => [unitIndex],
  });

export const buildDoublePagePreloadTargets = (options: {
  currentSpreadIndex: number;
  totalPages: number;
  direction: ReadingDirection;
  policy: ReaderPreloadPolicy;
}): Array<PreloadTarget> =>
  buildUnitPreloadTargets({
    currentUnit: options.currentSpreadIndex,
    totalUnits: Math.ceil(options.totalPages / 2),
    direction: options.direction,
    lookaheadUnits: options.policy.doubleLookaheadSpreads,
    lookbehindUnits: options.policy.doubleLookbehindSpreads,
    decodeAheadUnits: options.policy.decodeAheadSpreads,
    resolveUnitPages: (spreadIndex) =>
      getSpreadPageIndices(spreadIndex, options.totalPages, options.direction),
  });

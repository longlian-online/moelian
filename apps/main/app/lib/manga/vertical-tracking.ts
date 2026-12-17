import type { MangaPreloadPolicy } from './preload-policy';
import type { PreloadTarget } from './preload-scheduler';

export interface VerticalPageRect {
  index: number;
  top: number;
  bottom: number;
}

const VIEWPORT_ANCHOR_RATIO = 0.35;

export const resolveVerticalActivePage = (options: {
  pageRects: Array<VerticalPageRect>;
  viewportHeight: number;
  totalPages: number;
  atDocumentBottom: boolean;
  fallbackIndex: number;
}): number => {
  const { pageRects, viewportHeight, totalPages, atDocumentBottom, fallbackIndex } = options;
  if (totalPages <= 0) return 0;

  const clampedFallback = Math.min(Math.max(0, Math.floor(fallbackIndex)), totalPages - 1);
  if (atDocumentBottom) {
    return totalPages - 1;
  }
  if (pageRects.length === 0 || viewportHeight <= 0) {
    return clampedFallback;
  }

  const anchorY = viewportHeight * VIEWPORT_ANCHOR_RATIO;
  for (const rect of pageRects) {
    if (rect.top <= anchorY && rect.bottom >= anchorY) {
      return rect.index;
    }
  }

  let bestIndex = clampedFallback;
  let maxOverlap = 0;
  for (const rect of pageRects) {
    const overlap = Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0);
    if (overlap > maxOverlap) {
      maxOverlap = overlap;
      bestIndex = rect.index;
    }
  }
  return bestIndex;
};

export const buildVerticalPreloadTargets = (options: {
  visibleIndices: Array<number>;
  currentIndex: number;
  totalPages: number;
  direction: 1 | -1;
  viewportHeight: number;
  getPageHeight: (index: number) => number;
  policy: MangaPreloadPolicy;
}): Array<PreloadTarget> => {
  const {
    visibleIndices,
    currentIndex,
    totalPages,
    direction,
    viewportHeight,
    getPageHeight,
    policy,
  } = options;
  if (totalPages <= 0) return [];

  const clampedCurrent = Math.min(Math.max(0, Math.floor(currentIndex)), totalPages - 1);
  const normalizedVisible = visibleIndices
    .filter((index) => index >= 0 && index < totalPages)
    .toSorted((left, right) => left - right);
  const anchorVisible = normalizedVisible.length > 0 ? normalizedVisible : [clampedCurrent];

  const orderedVisible = direction === 1 ? anchorVisible : anchorVisible.toReversed();
  const seen = new Set<number>();
  const targets: Array<PreloadTarget> = [];

  const pushTarget = (target: PreloadTarget) => {
    if (target.index < 0 || target.index >= totalPages || seen.has(target.index)) return;
    seen.add(target.index);
    targets.push(target);
  };

  pushTarget({ index: clampedCurrent, priority: 'high', shouldDecode: true });
  for (const index of orderedVisible) {
    pushTarget({ index, priority: 'high', shouldDecode: true });
  }

  const safeViewportHeight = Math.max(1, viewportHeight);
  const minVisible = anchorVisible[0] ?? clampedCurrent;
  const maxVisible = anchorVisible.at(-1) ?? clampedCurrent;

  const aheadTargetPx = safeViewportHeight * policy.verticalAheadScreens;
  let aheadPx = 0;
  let aheadCount = 0;
  let cursor = direction === 1 ? maxVisible + 1 : minVisible - 1;

  while (cursor >= 0 && cursor < totalPages && aheadCount < policy.verticalMaxAheadPages) {
    aheadCount += 1;
    pushTarget({
      index: cursor,
      priority: 'auto',
      shouldDecode: aheadCount <= policy.decodeAheadPages,
    });
    aheadPx += Math.max(1, getPageHeight(cursor));
    if (aheadCount >= policy.verticalMinAheadPages && aheadPx >= aheadTargetPx) {
      break;
    }
    cursor += direction;
  }

  const behindTargetPx = safeViewportHeight * policy.verticalBehindScreens;
  let behindPx = 0;
  let behindCount = 0;
  let behindCursor = direction === 1 ? minVisible - 1 : maxVisible + 1;

  while (
    behindCursor >= 0 &&
    behindCursor < totalPages &&
    behindCount < policy.verticalMaxBehindPages
  ) {
    behindCount += 1;
    pushTarget({
      index: behindCursor,
      priority: 'low',
      shouldDecode: behindCount === 1,
    });
    behindPx += Math.max(1, getPageHeight(behindCursor));
    if (behindPx >= behindTargetPx) {
      break;
    }
    behindCursor -= direction;
  }

  return targets;
};

export const computeVerticalMountedIndices = (options: {
  totalPages: number;
  currentIndex: number;
  visibleIndices: Array<number>;
  preloadTargetIndices: Array<number>;
  policy: MangaPreloadPolicy;
}): Set<number> => {
  const { totalPages, currentIndex, visibleIndices, preloadTargetIndices, policy } = options;
  const mounted = new Set<number>();
  if (totalPages <= 0) return mounted;

  if (totalPages <= policy.recycleThreshold) {
    for (let index = 0; index < totalPages; index += 1) {
      mounted.add(index);
    }
    return mounted;
  }

  const start = Math.max(0, currentIndex - policy.recycleRadius);
  const end = Math.min(totalPages - 1, currentIndex + policy.recycleRadius);
  for (let index = start; index <= end; index += 1) {
    mounted.add(index);
  }
  for (const index of visibleIndices) {
    if (index >= 0 && index < totalPages) mounted.add(index);
  }
  for (const index of preloadTargetIndices) {
    if (index >= 0 && index < totalPages) mounted.add(index);
  }
  return mounted;
};

export const computeScrollAnchorDelta = (options: {
  pageIndex: number;
  activeIndex: number;
  rectTopBefore: number;
  heightBefore: number;
  heightAfter: number;
  isUserSliding: boolean;
  isRestoring: boolean;
}): number => {
  const {
    pageIndex,
    activeIndex,
    rectTopBefore,
    heightBefore,
    heightAfter,
    isUserSliding,
    isRestoring,
  } = options;
  if (isUserSliding || isRestoring) return 0;
  if (pageIndex >= activeIndex) return 0;
  if (rectTopBefore >= 0 && heightBefore <= 0) return 0;
  const delta = heightAfter - heightBefore;
  return Math.abs(delta) >= 1 ? delta : 0;
};

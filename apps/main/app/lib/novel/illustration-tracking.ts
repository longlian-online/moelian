import type { ReaderPreloadPolicy, ReadingDirection } from '~/lib/reader/preload-policy';
import type { PreloadTarget } from '~/lib/reader/preload-scheduler';

export interface NovelIllustrationRect {
  index: number;
  top: number;
  bottom: number;
}

export interface NovelChapterSectionRect {
  chapterId: number;
  top: number;
  bottom: number;
}

export interface NovelSegmentWindowShift {
  removedFrontIllustrations: number;
  addedFrontIllustrations: number;
  removedBackIllustrations: number;
  addedBackIllustrations: number;
  removedFrontChapters: number;
  addedFrontChapters: number;
  removedBackChapters: number;
  addedBackChapters: number;
  illustrationDelta: number;
  keptOldIllustrationEnd: number;
}

const DESKTOP_FRAME_CHROME_PX = 32;
const MOBILE_FRAME_CHROME_PX = 22;
const NOVEL_VIEWPORT_ANCHOR_RATIO = 0.35;
const NORMAL_NEXT_CHAPTER_REMAINING_SCREENS = 2.5;
const CONSTRAINED_NEXT_CHAPTER_REMAINING_SCREENS = 1;
const NORMAL_BOUNDARY_RATIO = 0.25;
const CONSTRAINED_BOUNDARY_RATIO = 0.15;

export const resolveActiveNovelChapterIndex = (options: {
  sectionRects: ReadonlyArray<NovelChapterSectionRect>;
  viewportTop: number;
  viewportHeight: number;
  atScrollBottom: boolean;
  fallbackIndex: number;
}): number => {
  const { sectionRects, viewportTop, viewportHeight, atScrollBottom, fallbackIndex } = options;
  if (sectionRects.length === 0) return 0;

  const clampedFallback = Math.min(Math.max(0, Math.floor(fallbackIndex)), sectionRects.length - 1);
  if (atScrollBottom) {
    return sectionRects.length - 1;
  }
  if (viewportHeight <= 0) {
    return clampedFallback;
  }

  const anchorY = viewportTop + viewportHeight * NOVEL_VIEWPORT_ANCHOR_RATIO;
  for (let index = 0; index < sectionRects.length; index += 1) {
    const rect = sectionRects[index];
    if (rect && rect.top <= anchorY && rect.bottom >= anchorY) {
      return index;
    }
  }

  const viewportBottom = viewportTop + viewportHeight;
  let bestIndex = clampedFallback;
  let maxOverlap = 0;
  for (let index = 0; index < sectionRects.length; index += 1) {
    const rect = sectionRects[index];
    if (!rect) continue;
    const overlap = Math.min(rect.bottom, viewportBottom) - Math.max(rect.top, viewportTop);
    if (overlap > maxOverlap) {
      maxOverlap = overlap;
      bestIndex = index;
    }
  }
  return bestIndex;
};

export const shouldLoadNextNovelChapter = (options: {
  activeSegmentIndex: number;
  loadedSegmentCount: number;
  sectionTop: number;
  sectionBottom: number;
  viewportTop: number;
  viewportHeight: number;
  direction: ReadingDirection;
  policy: Pick<ReaderPreloadPolicy, 'allowChapterPrefetch'>;
}): boolean => {
  const {
    activeSegmentIndex,
    loadedSegmentCount,
    sectionTop,
    sectionBottom,
    viewportTop,
    viewportHeight,
    direction,
    policy,
  } = options;
  if (loadedSegmentCount <= 0 || viewportHeight <= 0) return false;
  if (direction === -1) return false;
  if (activeSegmentIndex !== loadedSegmentCount - 1) return false;

  const sectionHeight = Math.max(1, sectionBottom - sectionTop);
  const viewportBottom = viewportTop + viewportHeight;
  const remainingBelow = Math.max(0, sectionBottom - viewportBottom);
  const leadScreens = policy.allowChapterPrefetch
    ? NORMAL_NEXT_CHAPTER_REMAINING_SCREENS
    : CONSTRAINED_NEXT_CHAPTER_REMAINING_SCREENS;
  const boundaryRatio = policy.allowChapterPrefetch
    ? NORMAL_BOUNDARY_RATIO
    : CONSTRAINED_BOUNDARY_RATIO;

  return (
    remainingBelow <= viewportHeight * leadScreens ||
    remainingBelow / sectionHeight <= boundaryRatio
  );
};

export const shouldLoadPrevNovelChapter = (options: {
  activeSegmentIndex: number;
  loadedSegmentCount: number;
  sectionTop: number;
  sectionBottom: number;
  viewportTop: number;
  viewportHeight: number;
  direction: ReadingDirection;
  policy: Pick<ReaderPreloadPolicy, 'allowChapterPrefetch'>;
}): boolean => {
  const {
    activeSegmentIndex,
    loadedSegmentCount,
    sectionTop,
    sectionBottom,
    viewportTop,
    viewportHeight,
    direction,
    policy,
  } = options;
  if (loadedSegmentCount <= 0 || viewportHeight <= 0) return false;
  if (activeSegmentIndex !== 0) return false;

  const sectionHeight = Math.max(1, sectionBottom - sectionTop);
  const remainingAbove = Math.max(0, viewportTop - sectionTop);
  const leadScreens = policy.allowChapterPrefetch
    ? NORMAL_NEXT_CHAPTER_REMAINING_SCREENS
    : CONSTRAINED_NEXT_CHAPTER_REMAINING_SCREENS;
  const boundaryRatio = policy.allowChapterPrefetch
    ? NORMAL_BOUNDARY_RATIO
    : CONSTRAINED_BOUNDARY_RATIO;

  if (direction === -1) {
    return (
      remainingAbove <= viewportHeight * leadScreens ||
      remainingAbove / sectionHeight <= boundaryRatio
    );
  }

  // 仅在单章且非短章（剩余下方距离大于预载阈值）时于章首静默预热上一章，防止 2 章窗口乒乓振荡。
  const viewportBottom = viewportTop + viewportHeight;
  const remainingBelow = Math.max(0, sectionBottom - viewportBottom);
  return (
    policy.allowChapterPrefetch &&
    loadedSegmentCount === 1 &&
    remainingAbove <= 4 &&
    remainingBelow > viewportHeight * leadScreens
  );
};

export const computeNovelSegmentWindowShift = (
  oldSegments: ReadonlyArray<{ chapterId: number; illustrationCount: number }>,
  nextSegments: ReadonlyArray<{ chapterId: number; illustrationCount: number }>,
): NovelSegmentWindowShift | null => {
  if (oldSegments.length === 0 || nextSegments.length === 0) return null;

  let oldMatchIndex = -1;
  let nextMatchIndex = -1;
  for (let i = 0; i < oldSegments.length; i += 1) {
    const oldId = oldSegments[i]?.chapterId;
    const found = nextSegments.findIndex((seg) => seg.chapterId === oldId);
    if (found >= 0) {
      oldMatchIndex = i;
      nextMatchIndex = found;
      break;
    }
  }
  if (oldMatchIndex < 0 || nextMatchIndex < 0) return null;

  let overlapLength = 0;
  while (
    oldMatchIndex + overlapLength < oldSegments.length &&
    nextMatchIndex + overlapLength < nextSegments.length &&
    oldSegments[oldMatchIndex + overlapLength]?.chapterId ===
      nextSegments[nextMatchIndex + overlapLength]?.chapterId
  ) {
    overlapLength += 1;
  }
  if (overlapLength === 0) return null;

  const removedFrontIllustrations = oldSegments
    .slice(0, oldMatchIndex)
    .reduce((sum, seg) => sum + seg.illustrationCount, 0);
  const addedFrontIllustrations = nextSegments
    .slice(0, nextMatchIndex)
    .reduce((sum, seg) => sum + seg.illustrationCount, 0);
  const removedBackIllustrations = oldSegments
    .slice(oldMatchIndex + overlapLength)
    .reduce((sum, seg) => sum + seg.illustrationCount, 0);
  const addedBackIllustrations = nextSegments
    .slice(nextMatchIndex + overlapLength)
    .reduce((sum, seg) => sum + seg.illustrationCount, 0);
  const oldTotalIllustrations = oldSegments.reduce((sum, seg) => sum + seg.illustrationCount, 0);

  return {
    removedFrontIllustrations,
    addedFrontIllustrations,
    removedBackIllustrations,
    addedBackIllustrations,
    removedFrontChapters: oldMatchIndex,
    addedFrontChapters: nextMatchIndex,
    removedBackChapters: oldSegments.length - (oldMatchIndex + overlapLength),
    addedBackChapters: nextSegments.length - (nextMatchIndex + overlapLength),
    illustrationDelta: addedFrontIllustrations - removedFrontIllustrations,
    keptOldIllustrationEnd: oldTotalIllustrations - removedBackIllustrations,
  };
};

export const buildNovelIllustrationPreloadTargets = (options: {
  rects: Array<NovelIllustrationRect>;
  viewportHeight: number;
  direction: ReadingDirection;
  policy: ReaderPreloadPolicy;
}): Array<PreloadTarget> => {
  const { rects, viewportHeight, direction, policy } = options;
  if (rects.length === 0) return [];

  const safeViewportHeight = Math.max(1, viewportHeight);
  const seen = new Set<number>();
  const targets: Array<PreloadTarget> = [];

  const pushTarget = (target: PreloadTarget) => {
    if (target.index < 0 || seen.has(target.index)) return;
    seen.add(target.index);
    targets.push(target);
  };

  const visibleRects: Array<NovelIllustrationRect> = [];
  const aheadCandidates: Array<{ index: number; distance: number }> = [];
  const behindCandidates: Array<{ index: number; distance: number }> = [];

  for (const rect of rects) {
    if (rect.index < 0) continue;
    if (rect.bottom > 0 && rect.top < safeViewportHeight) {
      visibleRects.push(rect);
      continue;
    }
    const isBelow = rect.top >= safeViewportHeight;
    const distance = isBelow ? rect.top - safeViewportHeight : -rect.bottom;
    const isAhead = direction === 1 ? isBelow : !isBelow;
    if (isAhead) {
      aheadCandidates.push({ index: rect.index, distance });
    } else {
      behindCandidates.push({ index: rect.index, distance });
    }
  }

  visibleRects.sort((left, right) =>
    direction === 1
      ? left.top - right.top || left.index - right.index
      : right.bottom - left.bottom || right.index - left.index,
  );
  for (const rect of visibleRects) {
    pushTarget({ index: rect.index, priority: 'high', shouldDecode: true });
  }

  aheadCandidates.sort(
    (left, right) =>
      left.distance - right.distance ||
      (direction === 1 ? left.index - right.index : right.index - left.index),
  );
  const aheadBudgetPx = safeViewportHeight * policy.verticalAheadScreens;
  let aheadCount = 0;
  for (const candidate of aheadCandidates) {
    if (candidate.distance > aheadBudgetPx || aheadCount >= policy.verticalMaxAheadPages) {
      break;
    }
    aheadCount += 1;
    pushTarget({
      index: candidate.index,
      priority: 'auto',
      shouldDecode: aheadCount <= policy.decodeAheadPages,
    });
  }

  // 顺向纯文字跨度超过预载窗口时，仅对最近 1 张远距插画做低优下载热身（不提前解码）。
  if (aheadCount === 0 && policy.allowChapterPrefetch && aheadCandidates[0]) {
    pushTarget({
      index: aheadCandidates[0].index,
      priority: 'low',
      shouldDecode: false,
    });
  }

  behindCandidates.sort(
    (left, right) =>
      left.distance - right.distance ||
      (direction === 1 ? right.index - left.index : left.index - right.index),
  );
  const behindBudgetPx = safeViewportHeight * policy.verticalBehindScreens;
  let behindCount = 0;
  for (const candidate of behindCandidates) {
    if (candidate.distance > behindBudgetPx || behindCount >= policy.verticalMaxBehindPages) {
      break;
    }
    behindCount += 1;
    pushTarget({
      index: candidate.index,
      priority: 'low',
      shouldDecode: behindCount === 1,
    });
  }

  return targets;
};

export const computeNovelIllustrationMountedIndices = (options: {
  totalIllustrations: number;
  anchorIndex: number;
  visibleIndices: Array<number>;
  preloadTargetIndices: Array<number>;
  policy: ReaderPreloadPolicy;
}): Set<number> => {
  const { totalIllustrations, anchorIndex, visibleIndices, preloadTargetIndices, policy } = options;
  const mounted = new Set<number>();
  if (totalIllustrations <= 0) return mounted;

  if (totalIllustrations <= policy.recycleThreshold) {
    for (let index = 0; index < totalIllustrations; index += 1) {
      mounted.add(index);
    }
    return mounted;
  }

  const clampedAnchor = Math.min(Math.max(0, Math.floor(anchorIndex)), totalIllustrations - 1);
  const start = Math.max(0, clampedAnchor - policy.recycleRadius);
  const end = Math.min(totalIllustrations - 1, clampedAnchor + policy.recycleRadius);
  for (let index = start; index <= end; index += 1) {
    mounted.add(index);
  }
  for (const index of visibleIndices) {
    if (index >= 0 && index < totalIllustrations) mounted.add(index);
  }
  for (const index of preloadTargetIndices) {
    if (index >= 0 && index < totalIllustrations) mounted.add(index);
  }
  return mounted;
};

export const resolveNovelFrameCardStyle = (options: {
  width?: number;
  height?: number;
  mobile?: boolean;
}): Record<string, string> => {
  const maxWidthPercent = options.mobile ? '92%' : '85%';
  if (
    options.width !== undefined &&
    options.height !== undefined &&
    options.width > 0 &&
    options.height > 0
  ) {
    const frameChromePx = options.mobile ? MOBILE_FRAME_CHROME_PX : DESKTOP_FRAME_CHROME_PX;
    return {
      width: '100%',
      maxWidth: `min(${maxWidthPercent}, ${options.width + frameChromePx}px)`,
    };
  }
  return {
    width: '100%',
    maxWidth: maxWidthPercent,
  };
};

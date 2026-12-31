import type { PublicChapterMangaPage } from '@moelian/contracts/public';
import type { ReaderPreloadPolicy, ReadingDirection } from '~/lib/reader/preload-policy';
import type { PreloadTarget } from '~/lib/reader/preload-scheduler';

export interface VerticalMangaChapterSegment {
  chapterId: number;
  pages: Array<PublicChapterMangaPage>;
}

export interface VerticalPageRect {
  index: number;
  top: number;
  bottom: number;
}

export interface VerticalChapterSegmentRange {
  chapterId: number;
  startIndex: number;
  pageCount: number;
}

export interface ResolvedVerticalChapterLocation {
  segmentIndex: number;
  chapterId: number;
  pageIndex: number;
  pageCount: number;
}

const VIEWPORT_ANCHOR_RATIO = 0.35;
const MIN_NEXT_CHAPTER_LEAD_PAGES = 4;
const CONSTRAINED_NEXT_CHAPTER_LEAD_PAGES = 2;
const NEXT_CHAPTER_LEAD_RATIO = 0.15;

/** 竖屏连续阅读的下一章触发提前量：常规网络至少提前 4 页并随章长增至前瞻上限，弱网收敛至 2 页。 */
export const resolveVerticalNextChapterLeadPages = (
  chapterPageCount: number,
  policy: Pick<ReaderPreloadPolicy, 'allowChapterPrefetch' | 'verticalMaxAheadPages'>,
): number => {
  if (chapterPageCount <= 0) return 0;
  if (!policy.allowChapterPrefetch) {
    return Math.min(chapterPageCount, CONSTRAINED_NEXT_CHAPTER_LEAD_PAGES);
  }
  const scaled = Math.ceil(chapterPageCount * NEXT_CHAPTER_LEAD_RATIO);
  const upperBound = Math.max(MIN_NEXT_CHAPTER_LEAD_PAGES, policy.verticalMaxAheadPages);
  return Math.min(
    chapterPageCount,
    Math.max(MIN_NEXT_CHAPTER_LEAD_PAGES, Math.min(upperBound, scaled)),
  );
};

export interface VerticalSegmentWindowShift {
  removedFrontPages: number;
  addedFrontPages: number;
  removedBackPages: number;
  addedBackPages: number;
  indexDelta: number;
  keptOldEnd: number;
}

/** 计算两次章节窗口快照之间的前/后增删页数，供 2 章滑动窗口做锚点补偿与索引平移。 */
export const computeSegmentWindowShift = (
  oldSegments: ReadonlyArray<Pick<VerticalChapterSegmentRange, 'chapterId' | 'pageCount'>>,
  nextSegments: ReadonlyArray<Pick<VerticalChapterSegmentRange, 'chapterId' | 'pageCount'>>,
): VerticalSegmentWindowShift | null => {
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

  const removedFrontPages = oldSegments
    .slice(0, oldMatchIndex)
    .reduce((sum, seg) => sum + seg.pageCount, 0);
  const addedFrontPages = nextSegments
    .slice(0, nextMatchIndex)
    .reduce((sum, seg) => sum + seg.pageCount, 0);
  const removedBackPages = oldSegments
    .slice(oldMatchIndex + overlapLength)
    .reduce((sum, seg) => sum + seg.pageCount, 0);
  const addedBackPages = nextSegments
    .slice(nextMatchIndex + overlapLength)
    .reduce((sum, seg) => sum + seg.pageCount, 0);
  const oldTotalPages = oldSegments.reduce((sum, seg) => sum + seg.pageCount, 0);

  return {
    removedFrontPages,
    addedFrontPages,
    removedBackPages,
    addedBackPages,
    indexDelta: addedFrontPages - removedFrontPages,
    keptOldEnd: oldTotalPages - removedBackPages,
  };
};

export const shouldLoadNextVerticalChapter = (options: {
  activeSegmentIndex: number;
  loadedSegmentCount: number;
  activePageIndexInChapter: number;
  activeChapterPageCount: number;
  direction?: ReadingDirection;
  policy: Pick<ReaderPreloadPolicy, 'allowChapterPrefetch' | 'verticalMaxAheadPages'>;
}): boolean => {
  const {
    activeSegmentIndex,
    loadedSegmentCount,
    activePageIndexInChapter,
    activeChapterPageCount,
    direction = 1,
    policy,
  } = options;
  if (loadedSegmentCount <= 0 || activeChapterPageCount <= 0) return false;
  // 向上回看时不向后加载下一章，避免 2 章滑动窗口与上滑预加载来回抖动。
  if (direction === -1) return false;
  // 仅当读者位于当前已追加的最后一章时才触发下一章，避免短章级联连载拉取多章。
  if (activeSegmentIndex !== loadedSegmentCount - 1) return false;
  const leadPages = resolveVerticalNextChapterLeadPages(activeChapterPageCount, policy);
  const remainingPages = activeChapterPageCount - activePageIndexInChapter;
  return remainingPages <= leadPages;
};

export const shouldLoadPrevVerticalChapter = (options: {
  activeSegmentIndex: number;
  loadedSegmentCount: number;
  activePageIndexInChapter: number;
  activeChapterPageCount: number;
  direction: ReadingDirection;
  policy: Pick<ReaderPreloadPolicy, 'allowChapterPrefetch' | 'verticalMaxAheadPages'>;
}): boolean => {
  const {
    activeSegmentIndex,
    loadedSegmentCount,
    activePageIndexInChapter,
    activeChapterPageCount,
    direction,
    policy,
  } = options;
  if (loadedSegmentCount <= 0 || activeChapterPageCount <= 0) return false;
  // 仅当读者位于当前已加载的最前一段时才触发上一章，防止向后级联拉取多章。
  if (activeSegmentIndex !== 0) return false;
  const leadPages = resolveVerticalNextChapterLeadPages(activeChapterPageCount, policy);
  if (direction === -1) {
    return activePageIndexInChapter < leadPages;
  }
  // 仅在单章且非短章末页区时于第 1 页静默预热上一章，避免与 2 章窗口的下一章加载乒乓振荡。
  return (
    policy.allowChapterPrefetch &&
    loadedSegmentCount === 1 &&
    activePageIndexInChapter === 0 &&
    activeChapterPageCount > leadPages
  );
};

export const resolveVerticalChapterLocation = (
  segments: ReadonlyArray<VerticalChapterSegmentRange>,
  globalPageIndex: number,
): ResolvedVerticalChapterLocation | null => {
  if (segments.length === 0) return null;
  const safeIndex = Math.max(0, Math.floor(globalPageIndex));
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const segment = segments[segmentIndex];
    if (!segment || segment.pageCount <= 0) continue;
    const endExclusive = segment.startIndex + segment.pageCount;
    if (safeIndex < endExclusive) {
      return {
        segmentIndex,
        chapterId: segment.chapterId,
        pageIndex: Math.max(0, safeIndex - segment.startIndex),
        pageCount: segment.pageCount,
      };
    }
  }
  const lastIndex = segments.length - 1;
  const last = segments[lastIndex];
  if (!last || last.pageCount <= 0) return null;
  return {
    segmentIndex: lastIndex,
    chapterId: last.chapterId,
    pageIndex: last.pageCount - 1,
    pageCount: last.pageCount,
  };
};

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
  direction: ReadingDirection;
  viewportHeight: number;
  getPageHeight: (index: number) => number;
  policy: ReaderPreloadPolicy;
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
  policy: ReaderPreloadPolicy;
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

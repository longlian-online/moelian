<script setup lang="ts">
import { normalizeImageResourceKey } from '@moelian/contracts/common';
import type { PublicChapterMangaPage, PublicWorkChapterItem } from '@moelian/contracts/public';
import type {
  VerticalChapterSegmentRange,
  VerticalMangaChapterSegment,
  VerticalPageRect,
} from '~/lib/manga/vertical-tracking';
import {
  buildVerticalPreloadTargets,
  computeSegmentWindowShift,
  computeVerticalMountedIndices,
  resolveVerticalActivePage,
  resolveVerticalChapterLocation,
  shouldLoadNextVerticalChapter,
  shouldLoadPrevVerticalChapter,
} from '~/lib/manga/vertical-tracking';
import type { ReadingDirection } from '~/lib/reader/preload-policy';
import { computeAnchoredScrollDelta, computeMedianAspectRatio } from '~/lib/reader/preload-policy';

interface NormalizedSegment extends VerticalMangaChapterSegment {
  startIndex: number;
}

const props = withDefaults(
  defineProps<{
    pages: Array<PublicChapterMangaPage>;
    chapters: Array<PublicWorkChapterItem>;
    segments?: Array<VerticalMangaChapterSegment>;
    initialPageIndex?: number;
    hasPrevChapter?: boolean;
    loadingPrevChapter?: boolean;
    prevChapterError?: boolean;
    prevChapterTitle?: string;
    prevChapterTo?: string;
    hasNextChapter?: boolean;
    loadingNextChapter?: boolean;
    nextChapterError?: boolean;
    nextChapterTitle?: string;
    nextChapterTo?: string;
  }>(),
  {
    segments: undefined,
    initialPageIndex: 0,
    prevChapterTitle: '',
    prevChapterTo: '',
    nextChapterTitle: '',
    nextChapterTo: '',
  },
);

const emit = defineEmits<{
  progressChange: [pageIndex: number];
  activeChapterChange: [payload: { chapterId: number; pageIndex: number; pageCount: number }];
  requestPrevChapter: [];
  retryPrevChapter: [];
  requestNextChapter: [];
  retryNextChapter: [];
}>();
defineSlots<{
  chapterInterstitial?(props: { previousChapterId: number; nextChapterId: number }): unknown;
  chapterEnd?(): unknown;
}>();

// 末页不足以越过 0.35*vh 重心线时的触底容差；方向阈值用于过滤微抖动防频繁翻转。
const BOTTOM_THRESHOLD_PX = 24;
const SCROLL_DIRECTION_DELTA_PX = 4;
const FALLBACK_CONTAINER_WIDTH_PX = 720;
// 与 .manga-reader-frame 桌面端 50% 宽度对齐，供首帧 DOM 尚未测量时估算页高。
const DESKTOP_CONTAINER_WIDTH_RATIO = 0.5;
const FALLBACK_VIEWPORT_HEIGHT_PX = 900;

const { isMobile } = useDevice();

const containerRef = useTemplateRef<{ $el?: unknown }>('containerRef');

const goTo = useGoTo();

const {
  readerMenu: sheet,
  chapterId: contextChapterId,
  suppressScrollNav,
} = useMangaReaderContext();

const normalizedSegments = computed<Array<NormalizedSegment>>(() => {
  const source: Array<VerticalMangaChapterSegment> =
    props.segments && props.segments.length > 0
      ? props.segments
      : [{ chapterId: contextChapterId.value, pages: props.pages }];

  const result: Array<NormalizedSegment> = [];
  let cursor = 0;
  for (const segment of source) {
    if (segment.pages.length === 0) continue;
    result.push({
      chapterId: segment.chapterId,
      pages: segment.pages,
      startIndex: cursor,
    });
    cursor += segment.pages.length;
  }
  return result;
});

const segmentRanges = computed<Array<VerticalChapterSegmentRange>>(() =>
  normalizedSegments.value.map((segment) => ({
    chapterId: segment.chapterId,
    startIndex: segment.startIndex,
    pageCount: segment.pages.length,
  })),
);

const flatPages = computed<Array<PublicChapterMangaPage>>(() =>
  normalizedSegments.value.flatMap((segment) => segment.pages),
);

const totalFlatPages = computed(() => flatPages.value.length);

const currentIndex = ref(0);
const travelDirection = ref<ReadingDirection>(1);
const sheetRefs = ref<Array<HTMLElement | undefined>>([]);
// 存量老章节缺省后端尺寸时的客户端实测宽高比缓存，用于动态更新中位数估算。
const measuredRatios = ref<Record<number, number>>({});
// 超长章节与多章连续流仅挂载当前与前瞻窗内的 <img>，外层容器保留 aspect-ratio 占位不塌陷。
const mountedIndices = shallowRef<Set<number>>(new Set());
const isUserSliding = ref(false);
// 挂载初值即为 true，拦截续读落地前的首帧 IO 回调，防止将目标页覆盖回第 0 页。
const isRestoring = ref(true);
// 上滑前插上一章期间冻结滚动判页与进度上报，补偿完锚点位移后再恢复。
const isPrepending = ref(false);

const activeLocation = computed(() =>
  resolveVerticalChapterLocation(segmentRanges.value, currentIndex.value),
);

const activeSegment = computed<NormalizedSegment | undefined>(() => {
  const index = activeLocation.value?.segmentIndex ?? 0;
  return normalizedSegments.value[index];
});

const activeChapterPageCount = computed(
  () => activeLocation.value?.pageCount ?? props.pages.length,
);

const activeLocalIndex = computed({
  get: () => activeLocation.value?.pageIndex ?? 0,
  set: (localIndex: number) => {
    const start = activeSegment.value?.startIndex ?? 0;
    const maxLocal = Math.max(0, activeChapterPageCount.value - 1);
    const clampedLocal = Math.min(Math.max(0, Math.floor(localIndex)), maxLocal);
    currentIndex.value = start + clampedLocal;
  },
});

const intersectingIndices = new Set<number>();
const elementIndexMap = new WeakMap<Element, number>();

let observer: IntersectionObserver | null = null;
let syncFrame = 0;
let settleFrame = 0;
let restoreFrame = 0;
let prependFrame = 0;
let lastScrollY = 0;
let topEdgeTouchStartY: number | null = null;
let disposed = false;

// 经函数读取以避开 TS 跨 await 控制流窄化误判 disposed 恒为 false。
const isDisposed = (): boolean => disposed;

const resolveChapterIdForGlobalIndex = (globalIndex: number): number | undefined =>
  resolveVerticalChapterLocation(segmentRanges.value, globalIndex)?.chapterId;

const handlePageLoaded = (index: number, dimensions: { width: number; height: number }) => {
  if (isDisposed()) return;
  const page = flatPages.value[index];
  // 后端已下发宽高时首帧即由 CSS aspect-ratio 锁定高度，无需估算回填或滚动补偿。
  if (page?.width && page.height) return;
  if (dimensions.width <= 0 || dimensions.height <= 0) return;

  // 仅测当前锚点页视口 top 差值：一次覆盖上方多页与中位数联动位移，且避免与浏览器 overflow-anchor 叠补。
  const activeEl = sheetRefs.value[currentIndex.value];
  const activeTopBefore = activeEl?.getBoundingClientRect().top;

  measuredRatios.value = {
    ...measuredRatios.value,
    [index]: dimensions.width / dimensions.height,
  };

  if (activeEl && activeTopBefore !== undefined) {
    void nextTick(() => {
      if (isDisposed()) return;
      const delta = computeAnchoredScrollDelta({
        activeTopBefore,
        activeTopAfter: activeEl.getBoundingClientRect().top,
        isUserSliding: isUserSliding.value,
        isRestoring: isRestoring.value || isPrepending.value,
      });
      if (delta !== 0) {
        window.scrollBy(0, delta);
        // 同步基准 scrollY，避免程序性补偿滚动被下一帧误判为反向阅读。
        lastScrollY = Math.max(0, window.scrollY);
      }
    });
  }
};

const loader = useReaderImageLoader(flatPages, {
  onPageLoaded: handlePageLoaded,
  resolveChapterIdForIndex: resolveChapterIdForGlobalIndex,
});

const globalMedianRatio = computed(() => {
  const ratios: Array<number> = [];
  for (let index = 0; index < flatPages.value.length; index += 1) {
    const page = flatPages.value[index];
    if (page?.width && page.height) {
      ratios.push(page.width / page.height);
      continue;
    }
    const measured = measuredRatios.value[index];
    if (measured !== undefined) {
      ratios.push(measured);
    }
  }
  return computeMedianAspectRatio(ratios);
});

const segmentMedianRatios = computed(() =>
  normalizedSegments.value.map((segment) => {
    const ratios: Array<number> = [];
    for (let localIndex = 0; localIndex < segment.pages.length; localIndex += 1) {
      const page = segment.pages[localIndex];
      if (page?.width && page.height) {
        ratios.push(page.width / page.height);
        continue;
      }
      const measured = measuredRatios.value[segment.startIndex + localIndex];
      if (measured !== undefined) {
        ratios.push(measured);
      }
    }
    return ratios.length > 0 ? computeMedianAspectRatio(ratios) : globalMedianRatio.value;
  }),
);

// 占位宽高比优先级：后端持久化宽高 > 客户端已加载实测比 > 本章动态中位数兜底。
const getPageAspectRatio = (globalIndex: number, segmentIndex?: number): number => {
  const page = flatPages.value[globalIndex];
  if (page?.width && page.height) {
    return page.width / page.height;
  }
  const measured = measuredRatios.value[globalIndex];
  if (measured !== undefined) return measured;
  if (segmentIndex !== undefined) {
    return segmentMedianRatios.value[segmentIndex] ?? globalMedianRatio.value;
  }
  const location = resolveVerticalChapterLocation(segmentRanges.value, globalIndex);
  return location
    ? (segmentMedianRatios.value[location.segmentIndex] ?? globalMedianRatio.value)
    : globalMedianRatio.value;
};

const getContainerWidth = (): number => {
  const rootEl = containerRef.value?.$el;
  if (rootEl instanceof HTMLElement && rootEl.clientWidth > 0) {
    return rootEl.clientWidth;
  }
  if (!import.meta.client) return FALLBACK_CONTAINER_WIDTH_PX;
  const viewportWidth = getLayoutViewportWidth();
  return isMobile.value ? viewportWidth : Math.round(viewportWidth * DESKTOP_CONTAINER_WIDTH_RATIO);
};

const estimatePageHeight = (index: number): number => {
  const el = sheetRefs.value[index];
  if (el && el.clientHeight > 0) {
    return el.clientHeight;
  }
  return getContainerWidth() / getPageAspectRatio(index);
};

// 按视口空间前瞻预算（配页数上下限护栏）生成预加载队列，并同步离屏 DOM 回收窗。
const syncPreloadWindow = (overrideVisible?: Array<number>) => {
  if (isDisposed()) return;
  const totalPages = totalFlatPages.value;
  if (totalPages <= 0) {
    mountedIndices.value = new Set();
    loader.setMountedIndices(mountedIndices.value);
    loader.setTargets([]);
    return;
  }

  const visibleIndices =
    overrideVisible ?? [...intersectingIndices].toSorted((left, right) => left - right);
  const viewportHeight = import.meta.client ? window.innerHeight : FALLBACK_VIEWPORT_HEIGHT_PX;
  const policy = loader.policy.value;

  const targets = buildVerticalPreloadTargets({
    visibleIndices,
    currentIndex: currentIndex.value,
    totalPages,
    direction: travelDirection.value,
    viewportHeight,
    getPageHeight: estimatePageHeight,
    policy,
  });

  const nextMounted = computeVerticalMountedIndices({
    totalPages,
    currentIndex: currentIndex.value,
    visibleIndices,
    preloadTargetIndices: targets.map((target) => target.index),
    policy,
  });

  // 先更新挂载窗再下发目标：调度器按 mounted ∪ targets 回收缓存，逆序会误删刚入窗页。
  mountedIndices.value = nextMounted;
  loader.setMountedIndices(nextMounted);
  loader.setTargets(targets);
};

const checkChapterBoundaryTriggers = () => {
  if (isDisposed() || isRestoring.value || isUserSliding.value || isPrepending.value) {
    return;
  }
  const location = activeLocation.value;
  if (!location) return;
  if (
    props.hasNextChapter &&
    !props.loadingNextChapter &&
    !props.nextChapterError &&
    shouldLoadNextVerticalChapter({
      activeSegmentIndex: location.segmentIndex,
      loadedSegmentCount: normalizedSegments.value.length,
      activePageIndexInChapter: location.pageIndex,
      activeChapterPageCount: location.pageCount,
      direction: travelDirection.value,
      policy: loader.policy.value,
    })
  ) {
    emit('requestNextChapter');
  }
  if (
    props.hasPrevChapter &&
    !props.loadingPrevChapter &&
    !props.prevChapterError &&
    shouldLoadPrevVerticalChapter({
      activeSegmentIndex: location.segmentIndex,
      loadedSegmentCount: normalizedSegments.value.length,
      activePageIndexInChapter: location.pageIndex,
      activeChapterPageCount: location.pageCount,
      direction: travelDirection.value,
      policy: loader.policy.value,
    })
  ) {
    emit('requestPrevChapter');
  }
};

// rAF 节流收敛滚动/缩放/IO 信号，用 0.35*vh 重心线与触底判定替代 0.5 阈值以适配超长条漫。
const updateActivePageAndWindow = () => {
  syncFrame = 0;
  if (isDisposed() || isUserSliding.value || isRestoring.value || isPrepending.value) return;

  const y = Math.max(0, window.scrollY);
  const deltaY = y - lastScrollY;
  lastScrollY = y;
  if (Math.abs(deltaY) >= SCROLL_DIRECTION_DELTA_PX) {
    travelDirection.value = deltaY > 0 ? 1 : -1;
  }

  const viewportHeight = window.innerHeight;
  const docHeight = document.documentElement.scrollHeight;
  const atDocumentBottom = docHeight > 0 && y + viewportHeight >= docHeight - BOTTOM_THRESHOLD_PX;

  // PERF: 仅测量当前相交页的布局几何，避免长章节每帧全量 getBoundingClientRect()；IO 未就绪时回退全量。
  const candidateIndices =
    intersectingIndices.size > 0
      ? [...intersectingIndices].toSorted((left, right) => left - right)
      : sheetRefs.value.map((_, index) => index);

  const pageRects: Array<VerticalPageRect> = [];
  for (const index of candidateIndices) {
    const el = sheetRefs.value[index];
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    pageRects.push({ index, top: rect.top, bottom: rect.bottom });
  }

  currentIndex.value = resolveVerticalActivePage({
    pageRects,
    viewportHeight,
    totalPages: totalFlatPages.value,
    atDocumentBottom,
    fallbackIndex: currentIndex.value,
  });

  syncPreloadWindow();
  checkChapterBoundaryTriggers();
};

const scheduleSync = () => {
  if (!syncFrame && !isDisposed()) {
    syncFrame = requestAnimationFrame(updateActivePageAndWindow);
  }
};

const observeElement = (el: HTMLElement, index: number) => {
  elementIndexMap.set(el, index);
  observer?.observe(el);
};

const setItemRef = (el: Element | ComponentPublicInstance | null, index: number) => {
  const previous = sheetRefs.value[index];
  if (!el) {
    if (previous) {
      // 节点卸载时同步移出 IO 与相交集，防止离屏残留索引污染可见页计算。
      observer?.unobserve(previous);
      intersectingIndices.delete(index);
      sheetRefs.value[index] = undefined;
    }
    return;
  }
  const domEl: unknown = el instanceof Element ? el : el.$el;
  if (!(domEl instanceof HTMLElement)) return;

  if (previous && previous !== domEl) {
    observer?.unobserve(previous);
  }

  if (index >= sheetRefs.value.length) {
    sheetRefs.value.length = index + 1;
  }
  sheetRefs.value[index] = domEl;
  observeElement(domEl, index);
};

const scrollToImage = async (index: number) => {
  const targetElement = sheetRefs.value[index];
  if (!targetElement) {
    isUserSliding.value = false;
    return;
  }
  await goTo(targetElement, {
    duration: 0,
    offset: 0,
  });
  if (isDisposed()) return;
  lastScrollY = Math.max(0, window.scrollY);
  if (settleFrame) {
    cancelAnimationFrame(settleFrame);
  }
  // 跳页落地后延一帧放开 isUserSliding，跳过 goTo 触发的尾随滚动事件并锁定目标页预加载。
  settleFrame = requestAnimationFrame(() => {
    settleFrame = 0;
    if (isDisposed()) return;
    isUserSliding.value = false;
    syncPreloadWindow([index]);
    checkChapterBoundaryTriggers();
  });
};

const scrollToChapter = (targetChapterId: number): boolean => {
  const target = normalizedSegments.value.find((segment) => segment.chapterId === targetChapterId);
  if (!target) return false;
  isUserSliding.value = true;
  currentIndex.value = target.startIndex;
  travelDirection.value = 1;
  syncPreloadWindow([target.startIndex]);
  void scrollToImage(target.startIndex);
  return true;
};

defineExpose({ scrollToChapter });

const onSliderStart = () => {
  // 拖动滑块期间暂停调度派发，避免快速扫过中间页浪费带宽与并发槽。
  isUserSliding.value = true;
  loader.setPaused(true);
};

const onSliderEnd = (finalLocalIndex: number) => {
  const segment = activeSegment.value;
  const start = segment?.startIndex ?? 0;
  const pageCount = segment?.pages.length ?? activeChapterPageCount.value;
  const clampedLocal = Math.min(
    Math.max(0, Math.floor(finalLocalIndex)),
    Math.max(0, pageCount - 1),
  );
  const clampedGlobal = start + clampedLocal;
  // 松手重置顺向并先切目标窗再恢复派发，确保立即抢占落点页而非继续拉取旧窗口。
  currentIndex.value = clampedGlobal;
  travelDirection.value = 1;
  syncPreloadWindow([clampedGlobal]);
  loader.setPaused(false);
  void scrollToImage(clampedGlobal);
};

watch(currentIndex, (newIndex) => {
  // 续读恢复与前插锚定期间屏蔽进度写回，避免初始第 0 页或索引平移误报；拖动期实时跟随预览定位。
  if (!isRestoring.value && !isPrepending.value) {
    const location = resolveVerticalChapterLocation(segmentRanges.value, newIndex);
    if (location) {
      emit('progressChange', location.pageIndex);
      emit('activeChapterChange', {
        chapterId: location.chapterId,
        pageIndex: location.pageIndex,
        pageCount: location.pageCount,
      });
    }
  }
  if (isUserSliding.value) {
    const targetElement = sheetRefs.value[newIndex];
    if (targetElement) {
      void goTo(targetElement, { duration: 0, offset: 0 });
    }
  }
});

watch(
  normalizedSegments,
  (nextSegments, oldSegments) => {
    const shift = computeSegmentWindowShift(
      oldSegments.map((segment) => ({
        chapterId: segment.chapterId,
        pageCount: segment.pages.length,
      })),
      nextSegments.map((segment) => ({
        chapterId: segment.chapterId,
        pageCount: segment.pages.length,
      })),
    );
    if (!shift) return;

    const { removedFrontPages, removedBackPages, addedFrontPages, addedBackPages, indexDelta } =
      shift;
    const hasFrontChange = removedFrontPages > 0 || addedFrontPages > 0;
    const hasAnyChange = hasFrontChange || removedBackPages > 0 || addedBackPages > 0;
    if (!hasAnyChange) return;

    const nextTotalPages = nextSegments.reduce((sum, segment) => sum + segment.pages.length, 0);

    if (hasFrontChange) {
      const anchorEl = sheetRefs.value[currentIndex.value];
      const anchorTopBefore = anchorEl?.getBoundingClientRect().top;

      isPrepending.value = true;
      if (suppressScrollNav) suppressScrollNav.value = true;

      currentIndex.value = Math.min(
        Math.max(0, currentIndex.value + indexDelta),
        Math.max(0, nextTotalPages - 1),
      );

      const shiftedRatios: Record<number, number> = {};
      for (const [key, ratio] of Object.entries(measuredRatios.value)) {
        const oldIdx = Number(key);
        if (oldIdx >= removedFrontPages && oldIdx < shift.keptOldEnd) {
          shiftedRatios[oldIdx + indexDelta] = ratio;
        }
      }
      measuredRatios.value = shiftedRatios;

      const shiftedIntersecting: Array<number> = [];
      for (const oldIdx of intersectingIndices) {
        if (oldIdx >= removedFrontPages && oldIdx < shift.keptOldEnd) {
          shiftedIntersecting.push(oldIdx + indexDelta);
        }
      }
      intersectingIndices.clear();
      for (const idx of shiftedIntersecting) {
        intersectingIndices.add(idx);
      }

      // 同步平移已挂载窗口，避免前插或释放旧章首帧误把当前正在阅读的章节画页卸载后重挂。
      const shiftedMounted = new Set<number>();
      for (const oldIdx of mountedIndices.value) {
        if (oldIdx >= removedFrontPages && oldIdx < shift.keptOldEnd) {
          shiftedMounted.add(oldIdx + indexDelta);
        }
      }
      mountedIndices.value = shiftedMounted;
      loader.setMountedIndices(shiftedMounted);

      const keptRefs = sheetRefs.value.slice(removedFrontPages, shift.keptOldEnd);
      sheetRefs.value = [
        ...Array.from<HTMLElement | undefined>({ length: addedFrontPages }),
        ...keptRefs,
        ...Array.from<HTMLElement | undefined>({ length: addedBackPages }),
      ];

      void nextTick(() => {
        if (isDisposed()) return;
        if (anchorEl && anchorTopBefore !== undefined) {
          const delta = anchorEl.getBoundingClientRect().top - anchorTopBefore;
          if (Math.abs(delta) >= 1) {
            window.scrollBy(0, delta);
          }
        }
        lastScrollY = Math.max(0, window.scrollY);
        syncPreloadWindow();
        if (prependFrame) {
          cancelAnimationFrame(prependFrame);
        }
        prependFrame = requestAnimationFrame(() => {
          prependFrame = 0;
          if (isDisposed()) return;
          isPrepending.value = false;
          if (suppressScrollNav) suppressScrollNav.value = false;
          lastScrollY = Math.max(0, window.scrollY);
          checkChapterBoundaryTriggers();
        });
      });
      return;
    }

    if (removedBackPages > 0) {
      for (const key of Object.keys(measuredRatios.value)) {
        if (Number(key) >= shift.keptOldEnd) {
          Reflect.deleteProperty(measuredRatios.value, key);
        }
      }
      for (const oldIdx of intersectingIndices) {
        if (oldIdx >= shift.keptOldEnd) {
          intersectingIndices.delete(oldIdx);
        }
      }
      sheetRefs.value.length = Math.min(sheetRefs.value.length, nextTotalPages);
    }

    if (!isRestoring.value && !isUserSliding.value) {
      void nextTick(() => {
        if (isDisposed()) return;
        syncPreloadWindow();
      });
    }
  },
  { flush: 'pre' },
);

watch(
  [
    () => loader.policy.value,
    () => props.hasPrevChapter,
    () => props.loadingPrevChapter,
    () => props.prevChapterError,
    () => props.hasNextChapter,
    () => props.loadingNextChapter,
    () => props.nextChapterError,
  ],
  () => {
    // 网络或省流档位切换时按新预算重算预加载与回收窗，拖动与恢复期延后至结束时同步。
    if (!isUserSliding.value && !isRestoring.value && !isPrepending.value) {
      syncPreloadWindow();
      checkChapterBoundaryTriggers();
    }
  },
);

const triggerTopEdgeUpwardIntent = () => {
  if (
    isDisposed() ||
    isRestoring.value ||
    isUserSliding.value ||
    isPrepending.value ||
    !props.hasPrevChapter
  ) {
    return;
  }
  if (window.scrollY > 4) return;
  travelDirection.value = -1;
  checkChapterBoundaryTriggers();
};

const handleWheelAtTop = (event: WheelEvent) => {
  if (event.deltaY < 0) {
    triggerTopEdgeUpwardIntent();
  }
};

const handleTouchStartAtTop = (event: TouchEvent) => {
  topEdgeTouchStartY = window.scrollY <= 4 ? (event.touches[0]?.clientY ?? null) : null;
};

const handleTouchMoveAtTop = (event: TouchEvent) => {
  if (topEdgeTouchStartY === null) return;
  const currentY = event.touches[0]?.clientY;
  if (currentY !== undefined && currentY - topEdgeTouchStartY >= 12) {
    topEdgeTouchStartY = null;
    triggerTopEdgeUpwardIntent();
  }
};

const handleTouchEndAtTop = () => {
  topEdgeTouchStartY = null;
};

onMounted(() => {
  lastScrollY = Math.max(0, window.scrollY);

  // IO 仅以 threshold: 0 维护视口相交集合，不直接判页；实际当前页交由 rAF 内重心线计算。
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const index = elementIndexMap.get(entry.target);
        if (index === undefined) continue;
        if (entry.isIntersecting) {
          intersectingIndices.add(index);
        } else {
          intersectingIndices.delete(index);
        }
      }
      scheduleSync();
    },
    {
      root: null,
      threshold: 0,
      rootMargin: '0px',
    },
  );

  // 首轮模板 ref 回调早于 onMounted 触发，此处补注册已收集的画页节点。
  for (let index = 0; index < sheetRefs.value.length; index += 1) {
    const el = sheetRefs.value[index];
    if (el) observeElement(el, index);
  }

  window.addEventListener('scroll', scheduleSync, { passive: true });
  window.addEventListener('resize', scheduleSync, { passive: true });
  window.addEventListener('wheel', handleWheelAtTop, { passive: true });
  window.addEventListener('touchstart', handleTouchStartAtTop, { passive: true });
  window.addEventListener('touchmove', handleTouchMoveAtTop, { passive: true });
  window.addEventListener('touchend', handleTouchEndAtTop, { passive: true });

  // 续读恢复：先锚定初始页预加载并滚至目标，落地后延一帧放开 isRestoring 防首帧 IO 抢跑。
  const restoreInitialPosition = async () => {
    await nextTick();
    if (isDisposed()) return;
    const firstSegmentLength = normalizedSegments.value[0]?.pages.length ?? totalFlatPages.value;
    const initialIndex = Math.min(
      Math.max(0, Math.floor(props.initialPageIndex)),
      Math.max(0, firstSegmentLength - 1),
    );
    currentIndex.value = initialIndex;
    syncPreloadWindow([initialIndex]);
    if (initialIndex > 0) {
      await scrollToImage(initialIndex);
      if (isDisposed()) return;
    }
    restoreFrame = requestAnimationFrame(() => {
      restoreFrame = 0;
      if (isDisposed()) return;
      isRestoring.value = false;
      lastScrollY = Math.max(0, window.scrollY);
      checkChapterBoundaryTriggers();
    });
  };
  void restoreInitialPosition();
});

onBeforeUnmount(() => {
  // 置位 disposed 并取消全部挂起 rAF，拦截卸载后残留的 nextTick 与回调状态写入。
  disposed = true;
  observer?.disconnect();
  observer = null;
  window.removeEventListener('scroll', scheduleSync);
  window.removeEventListener('resize', scheduleSync);
  window.removeEventListener('wheel', handleWheelAtTop);
  window.removeEventListener('touchstart', handleTouchStartAtTop);
  window.removeEventListener('touchmove', handleTouchMoveAtTop);
  window.removeEventListener('touchend', handleTouchEndAtTop);
  if (suppressScrollNav) suppressScrollNav.value = false;
  if (syncFrame) {
    cancelAnimationFrame(syncFrame);
    syncFrame = 0;
  }
  if (settleFrame) {
    cancelAnimationFrame(settleFrame);
    settleFrame = 0;
  }
  if (restoreFrame) {
    cancelAnimationFrame(restoreFrame);
    restoreFrame = 0;
  }
  if (prependFrame) {
    cancelAnimationFrame(prependFrame);
    prependFrame = 0;
  }
});
</script>

<template>
  <VContainer ref="containerRef" class="pa-0 manga-reader-frame">
    <div
      v-if="props.hasPrevChapter && (props.loadingPrevChapter || props.prevChapterError)"
      class="manga-prev-chapter-status reader-chapter-end"
      @click.stop
      @pointerdown.stop
    >
      <div v-if="props.loadingPrevChapter" class="manga-next-chapter-loading" role="status">
        <VProgressCircular indeterminate size="20" width="2" color="primary" />
        <span
          >正在加载上一章{{ props.prevChapterTitle ? `：${props.prevChapterTitle}` : '…' }}</span
        >
      </div>
      <div v-else-if="props.prevChapterError" class="manga-next-chapter-error" role="alert">
        <span>上一章加载失败</span>
        <div class="manga-next-chapter-error-actions">
          <VBtn size="small" color="primary" variant="flat" @click="emit('retryPrevChapter')">
            重试加载
          </VBtn>
          <VBtn v-if="props.prevChapterTo" size="small" variant="text" :to="props.prevChapterTo">
            直接跳转上一章
          </VBtn>
        </div>
      </div>
    </div>

    <VSheet color="transparent" @contextmenu.prevent="sheet = !sheet">
      <template v-for="(segment, segmentIndex) in normalizedSegments" :key="segment.chapterId">
        <div
          v-for="(page, localIndex) in segment.pages"
          :key="`${segment.chapterId}:${normalizeImageResourceKey(page.url) || `page-${localIndex}`}`"
          :ref="(el) => setItemRef(el, segment.startIndex + localIndex)"
          class="manga-page-sheet"
          :data-chapter-id="segment.chapterId"
        >
          <MangaPageImage
            :src="page.url"
            :alt="`第 ${localIndex + 1} 页`"
            :state="loader.getPageState(segment.startIndex + localIndex)"
            :image-element="loader.getImageElement(segment.startIndex + localIndex)"
            :mounted="mountedIndices.has(segment.startIndex + localIndex)"
            :aspect-ratio="getPageAspectRatio(segment.startIndex + localIndex, segmentIndex)"
            fit="width"
            @retry="loader.retryPage(segment.startIndex + localIndex)"
          />
        </div>
        <div
          v-if="segmentIndex < normalizedSegments.length - 1"
          class="manga-chapter-interstitial"
          :data-chapter-interstitial-after="segment.chapterId"
          :data-chapter-interstitial-before="normalizedSegments[segmentIndex + 1]?.chapterId"
          aria-hidden="true"
        >
          <slot
            name="chapterInterstitial"
            :previous-chapter-id="segment.chapterId"
            :next-chapter-id="normalizedSegments[segmentIndex + 1]?.chapterId ?? 0"
          />
        </div>
      </template>
    </VSheet>

    <div
      v-if="props.hasNextChapter && (props.loadingNextChapter || props.nextChapterError)"
      class="manga-next-chapter-status reader-chapter-end"
      @click.stop
      @pointerdown.stop
    >
      <div v-if="props.loadingNextChapter" class="manga-next-chapter-loading" role="status">
        <VProgressCircular indeterminate size="20" width="2" color="primary" />
        <span
          >正在加载下一章{{ props.nextChapterTitle ? `：${props.nextChapterTitle}` : '…' }}</span
        >
      </div>
      <div v-else-if="props.nextChapterError" class="manga-next-chapter-error" role="alert">
        <span>下一章加载失败</span>
        <div class="manga-next-chapter-error-actions">
          <VBtn size="small" color="primary" variant="flat" @click="emit('retryNextChapter')">
            重试加载
          </VBtn>
          <VBtn v-if="props.nextChapterTo" size="small" variant="text" :to="props.nextChapterTo">
            直接跳转下一章
          </VBtn>
        </div>
      </div>
    </div>
    <slot v-else-if="!props.hasNextChapter" name="chapterEnd" />

    <MangaReaderBottomSheet v-model="sheet" :chapters="props.chapters">
      <template #pageSlider>
        <VSlider
          v-model="activeLocalIndex"
          hide-details
          :max="Math.max(0, activeChapterPageCount - 1)"
          :min="0"
          :step="1"
          thumb-label
          show-ticks
          @start="onSliderStart"
          @end="onSliderEnd"
        >
          <template #append>
            <div class="ms-2 text-body-medium">
              {{ activeLocalIndex + 1 }}/{{ activeChapterPageCount }}
            </div>
          </template>
          <template #thumb-label>
            {{ activeLocalIndex + 1 }}
          </template>
        </VSlider>
      </template>
    </MangaReaderBottomSheet>
  </VContainer>
</template>

<style scoped>
.manga-page-sheet {
  width: 100%;
  background: rgb(var(--v-theme-background));
}

.manga-chapter-interstitial {
  width: 100%;
  height: 0;
  overflow: hidden;
  background: #000;
}

.manga-prev-chapter-status {
  display: flex;
  justify-content: center;
  width: 100%;
  padding: calc(20px + env(safe-area-inset-top)) 16px 20px;
  color: rgb(var(--v-theme-on-surface));
}

.manga-next-chapter-status {
  display: flex;
  justify-content: center;
  width: 100%;
  padding: 24px 16px calc(36px + env(safe-area-inset-bottom));
  color: rgb(var(--v-theme-on-surface));
}

.manga-next-chapter-loading,
.manga-next-chapter-error {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 14px;
  opacity: 0.85;
}

.manga-next-chapter-error {
  flex-direction: column;
}

.manga-next-chapter-error-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>

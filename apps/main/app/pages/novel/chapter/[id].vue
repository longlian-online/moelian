<script setup lang="ts">
import {
  ContentType,
  normalizeImageResourceKey,
  resolveReaderClassificationScene,
} from '@moelian/contracts/common';
import type {
  PublicChapterContent,
  PublicWorkChapterItem,
  PublicWorkDetail,
} from '@moelian/contracts/public';
import { PublicChapterIdParamsSchema } from '@moelian/contracts/public';
import type { UserReadingPosition } from '@moelian/contracts/user';
import type { NovelChapterSectionRect } from '~/lib/novel/illustration-tracking';
import {
  resolveActiveNovelChapterIndex,
  shouldLoadNextNovelChapter,
  shouldLoadPrevNovelChapter,
} from '~/lib/novel/illustration-tracking';
import { fetchChapterContentClientCached } from '~/lib/reader/chapter-prefetch';
import type { ReadingDirection } from '~/lib/reader/preload-policy';
import type { NovelChapterSegment, NovelReadingBlock } from '~/types/novel-content';
import { READER_CLASSIFICATION_PROMPT_ENABLED } from '~/utils/chapterEnd';
import type { NovelShareData } from '~/utils/novelShare';

type NovelReadingPosition = Extract<UserReadingPosition, { kind: 'novel' }>;

defineOptions({
  name: 'NovelChapterReaderPage',
});

definePageMeta({
  layout: 'reader',
  key: (route) => route.path,
  readerTheme: 'novel',
});

const MAX_ALIVE_NOVEL_CHAPTERS = 2;
const SCROLL_DIRECTION_DELTA_PX = 4;
const BOTTOM_THRESHOLD_PX = 24;
const OPENING_ILLUSTRATION_PRELOAD_MAX_BLOCK_INDEX = 3;

const buildNovelBlocks = (content: PublicChapterContent): Array<NovelReadingBlock> => {
  const rawBlocks = content.novel?.blocks ?? [];
  let imageIndex = 0;
  return rawBlocks.map((block, index): NovelReadingBlock => {
    if (block.type === 'img') {
      const currentImageIndex = imageIndex;
      imageIndex += 1;
      const item: NovelReadingBlock = {
        id: `${content.chapterId}:img-${currentImageIndex + 1}-${normalizeImageResourceKey(block.url)}`,
        type: 'img',
        imageIndex: currentImageIndex,
        url: block.url,
        label: `插画1-${currentImageIndex + 1}`,
      };
      if (block.width !== undefined && block.height !== undefined) {
        item.width = block.width;
        item.height = block.height;
      }
      return item;
    }
    return {
      id: `${content.chapterId}:text-${index}`,
      type: 'text',
      content: block.content,
    };
  });
};

const route = useRoute();
const parsedParams = computed(() => PublicChapterIdParamsSchema.safeParse(route.params));
const validChapterId = computed(() => parsedParams.value.success);
const routeChapterId = computed(() =>
  parsedParams.value.success ? parsedParams.value.data.id : 0,
);
const publicApi = usePublicApi();
const { isMobile } = useDevice();
const preloadPolicy = useReaderPreloadPolicy();
const isChangeTheme = ref(false);
const isShareDialog = ref(false);
const isWorkShareDialog = ref(false);
const workShareDetail = ref<PublicWorkDetail | null>(null);
const workShareUrl = ref('');
const tip = useTip();
const { trackWorkShare, trackNovelQuoteShare } = useAnalytics();
let loadingWorkShare = false;

const loadedChapters = ref<Array<PublicChapterContent>>([]);
const activeChapterId = ref(routeChapterId.value);
const chapterId = computed(() => activeChapterId.value);
const selectedChapterId = ref<number | null>(validChapterId.value ? routeChapterId.value : null);
const loadingPrevChapter = ref(false);
const prevChapterError = ref(false);
const loadingNextChapter = ref(false);
const nextChapterError = ref(false);
const isWindowAdjusting = ref(false);

const shareData = ref<NovelShareData | null>(null);
let initialNovelPosition: NovelReadingPosition | null = null;
let hasRestoredNovelPosition = false;
let hasScrolledAwayFromTop = false;
const isRestoringProgress = ref(false);
let pendingNovelPosition: NovelReadingPosition = {
  kind: 'novel',
  percentage: 0,
  anchorIndex: 0,
  offsetRatio: 0,
};
const chapterPositions = new Map<number, NovelReadingPosition>();
let seamlessTransitionChapterId: number | null = null;
let lastScrollY = 0;
let travelDirection: ReadingDirection = 1;
let topEdgeTouchStartY: number | null = null;

let bypassChapterCache = false;
const {
  data: chapterResponse,
  error: chapterError,
  pending: chapterPending,
  status: chapterRequestStatus,
  refresh: refreshChapter,
} = await useAsyncData(
  () => `novel-chapter:${routeChapterId.value}`,
  () => {
    const bypass = bypassChapterCache;
    bypassChapterCache = false;
    return fetchChapterContentClientCached(
      routeChapterId.value,
      () => publicApi.chapters.getContent({ params: { id: routeChapterId.value } }),
      { bypassCache: bypass },
    );
  },
  { lazy: true, immediate: validChapterId.value },
);
const isLoading = computed(
  () => validChapterId.value && (chapterPending.value || chapterRequestStatus.value === 'idle'),
);

watch(
  chapterResponse,
  (fresh) => {
    if (!fresh) return;
    const existingIndex = loadedChapters.value.findIndex(
      (item) => item.chapterId === fresh.chapterId,
    );
    if (existingIndex >= 0) {
      const nextList = [...loadedChapters.value];
      nextList[existingIndex] = fresh;
      loadedChapters.value = nextList;
    } else if (loadedChapters.value.length === 0) {
      loadedChapters.value = [fresh];
    }
  },
  { immediate: true },
);

watch(routeChapterId, (nextRouteId) => {
  activeChapterId.value = nextRouteId;
  selectedChapterId.value = validChapterId.value ? nextRouteId : null;
  loadedChapters.value = chapterResponse.value ? [chapterResponse.value] : [];
  loadingPrevChapter.value = false;
  prevChapterError.value = false;
  loadingNextChapter.value = false;
  nextChapterError.value = false;
  isWindowAdjusting.value = false;
  chapterPositions.clear();
  seamlessTransitionChapterId = null;
  travelDirection = 1;
  lastScrollY = 0;
});

useChapterUrlRefresh({
  chapterId,
  enabled: validChapterId,
  onRefreshed: (fresh) => {
    if (fresh.chapterId === routeChapterId.value) {
      chapterResponse.value = fresh;
    }
    const existingIndex = loadedChapters.value.findIndex(
      (item) => item.chapterId === fresh.chapterId,
    );
    if (existingIndex >= 0) {
      const nextList = [...loadedChapters.value];
      nextList[existingIndex] = fresh;
      loadedChapters.value = nextList;
    }
  },
});

const chapterData = computed(
  () =>
    loadedChapters.value.find((item) => item.chapterId === activeChapterId.value) ??
    chapterResponse.value ??
    null,
);

const chapters = computed<Array<PublicWorkChapterItem>>(() =>
  (chapterData.value?.chapters ?? []).slice(),
);

const chapterTitleById = computed(() => {
  const map = new Map<number, string>();
  for (const item of chapters.value) {
    map.set(item.id, formatChapterTitle(item.title, item.sortOrder, 'novel'));
  }
  return map;
});

const loadedSegments = computed<Array<NovelChapterSegment>>(() =>
  loadedChapters.value
    .map((item) => ({
      chapterId: item.chapterId,
      chapterTitle: chapterTitleById.value.get(item.chapterId) ?? '',
      blocks: buildNovelBlocks(item),
    }))
    .filter((segment) => segment.blocks.length > 0),
);

const loadedContent = computed<Array<NovelReadingBlock>>(() => {
  const activeSegment = loadedSegments.value.find(
    (segment) => segment.chapterId === activeChapterId.value,
  );
  if (activeSegment) return activeSegment.blocks;
  return chapterData.value ? buildNovelBlocks(chapterData.value) : [];
});

const chapterResponseStatus = computed(() => {
  if (!validChapterId.value) return 404;
  if (chapterData.value && chapterData.value.contentType !== ContentType.Novel) return 404;
  return getWorkDetailStatus(Boolean(chapterData.value), chapterError.value, isLoading.value);
});
const loadFailed = computed(
  () =>
    !isLoading.value &&
    chapterResponseStatus.value !== 404 &&
    (chapterResponseStatus.value !== 200 || loadedContent.value.length === 0),
);

const openWorkShare = async () => {
  const work = chapterData.value?.work;
  if (!work || loadingWorkShare) return;
  trackWorkShare(work.id, chapterId.value);
  loadingWorkShare = true;
  try {
    workShareDetail.value = await publicApi.works.get({ params: { id: work.id } });
    workShareUrl.value = `${window.location.origin}/novel/${work.id}`;
    isWorkShareDialog.value = true;
  } catch {
    tip.error('作品分享加载失败，请重试');
  } finally {
    loadingWorkShare = false;
  }
};

const { recordProgress } = useChapterAnalytics(
  () => {
    const chapter = chapterData.value;
    if (
      !chapter ||
      chapterResponseStatus.value !== 200 ||
      isLoading.value ||
      loadFailed.value ||
      !loadedContent.value.length
    )
      return undefined;
    return { chapterId: chapter.chapterId, workId: chapter.work.id };
  },
  { allowSeamlessChapterChange: true },
);

const retryContent = async () => {
  if (isLoading.value) return;
  bypassChapterCache = true;
  await refreshChapter();
};

const currentChapter = computed(
  () =>
    chapters.value.find((c) => c.id === chapterId.value) ?? {
      id: 0,
      sortOrder: 0,
      title: '正在加载',
    },
);

const currentIndex = computed(() =>
  chapters.value.findIndex((c) => c.id === currentChapter.value.id),
);

const isFirstChapter = computed(() => currentIndex.value === 0);
const isLastChapter = computed(() => currentIndex.value === chapters.value.length - 1);

const prevChapter = computed(() => {
  if (isFirstChapter.value) return null;
  return chapters.value[currentIndex.value - 1] ?? null;
});

const nextChapter = computed(() => {
  if (isLastChapter.value) return null;
  return chapters.value[currentIndex.value + 1] ?? null;
});

const firstLoadedChapterId = computed(
  () => loadedSegments.value[0]?.chapterId ?? activeChapterId.value,
);
const firstLoadedChapterIndex = computed(() =>
  chapters.value.findIndex((c) => c.id === firstLoadedChapterId.value),
);
const upcomingPrependChapter = computed(() =>
  firstLoadedChapterIndex.value > 0
    ? (chapters.value[firstLoadedChapterIndex.value - 1] ?? null)
    : null,
);
const hasMorePrevChapters = computed(() => Boolean(upcomingPrependChapter.value));
const upcomingPrependChapterTitle = computed(() =>
  upcomingPrependChapter.value
    ? formatChapterTitle(
        upcomingPrependChapter.value.title,
        upcomingPrependChapter.value.sortOrder,
        'novel',
      )
    : '',
);
const upcomingPrependChapterTo = computed(() =>
  upcomingPrependChapter.value ? `/novel/chapter/${upcomingPrependChapter.value.id}` : '',
);

const lastLoadedChapterId = computed(
  () => loadedSegments.value.at(-1)?.chapterId ?? activeChapterId.value,
);
const lastLoadedChapterIndex = computed(() =>
  chapters.value.findIndex((c) => c.id === lastLoadedChapterId.value),
);
const upcomingAppendChapter = computed(() =>
  lastLoadedChapterIndex.value >= 0
    ? (chapters.value[lastLoadedChapterIndex.value + 1] ?? null)
    : null,
);
const hasMoreNextChapters = computed(() => Boolean(upcomingAppendChapter.value));
const upcomingAppendChapterTitle = computed(() =>
  upcomingAppendChapter.value
    ? formatChapterTitle(
        upcomingAppendChapter.value.title,
        upcomingAppendChapter.value.sortOrder,
        'novel',
      )
    : '',
);
const upcomingAppendChapterTo = computed(() =>
  upcomingAppendChapter.value ? `/novel/chapter/${upcomingAppendChapter.value.id}` : '',
);

const workPath = computed(() =>
  chapterData.value?.work ? `/novel/${chapterData.value.work.id}` : '/novel',
);

const getMobileScroll = () => document.querySelector<HTMLElement>('[data-novel-scroll]');
const getScrollY = () => getMobileScroll()?.scrollTop ?? window.scrollY;
const getMaxScroll = () => {
  const area = getMobileScroll();
  return Math.max(
    0,
    area
      ? area.scrollHeight - area.clientHeight
      : document.documentElement.scrollHeight - window.innerHeight,
  );
};
const getViewportMetrics = () => {
  const area = getMobileScroll();
  if (area) {
    const rect = area.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      height: Math.max(1, area.clientHeight || rect.height),
    };
  }
  const height = Math.max(1, window.innerHeight);
  return { top: 0, bottom: height, height };
};
const getNovelTopInset = () => {
  const area = getMobileScroll();
  if (area) return area.getBoundingClientRect().top;
  const bar = document.querySelector<HTMLElement>('[data-novel-top-bar]');
  return bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
};

const scrollToLoadedChapter = (targetChapterId: number): boolean => {
  const section = document.querySelector<HTMLElement>(`[data-novel-chapter="${targetChapterId}"]`);
  if (!section) return false;
  const area = getMobileScroll();
  const topInset = getNovelTopInset();
  const targetTop = Math.max(0, getScrollY() + section.getBoundingClientRect().top - topInset);
  (area ?? window).scrollTo({ top: targetTop, behavior: 'auto' });
  lastScrollY = Math.max(0, getScrollY());
  if (targetChapterId !== activeChapterId.value) {
    seamlessTransitionChapterId = targetChapterId;
    activeChapterId.value = targetChapterId;
    selectedChapterId.value = targetChapterId;
    if (import.meta.client) {
      window.history.replaceState(window.history.state, '', `/novel/chapter/${targetChapterId}`);
    }
  }
  return true;
};

const navigateToChapter = (chapter: PublicWorkChapterItem) => {
  if (scrollToLoadedChapter(chapter.id)) return;
  void navigateTo(`/novel/chapter/${chapter.id}`);
};

watch(selectedChapterId, (id) => {
  if (id && id !== chapterId.value) {
    if (scrollToLoadedChapter(id)) return;
    void navigateTo(`/novel/chapter/${id}`);
  }
});

const getActiveSectionElement = (): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-novel-chapter="${activeChapterId.value}"]`) ??
  document.querySelector<HTMLElement>('[data-novel-chapter]');

const measurePositionInSection = (section: HTMLElement | null): NovelReadingPosition => {
  const topInset = getNovelTopInset();
  const viewport = getViewportMetrics();
  const blocks = section
    ? [...section.querySelectorAll<HTMLElement>('[data-reading-block]')]
    : [...document.querySelectorAll<HTMLElement>('[data-reading-block]')];
  const anchor =
    blocks.find((element) => element.getBoundingClientRect().bottom > topInset) ?? blocks.at(-1);
  const anchorIndex = Number(anchor?.dataset.readingBlock ?? 0);
  const rect = anchor?.getBoundingClientRect();
  const offsetRatio = rect
    ? Math.min(1, Math.max(0, (topInset - rect.top) / Math.max(1, rect.height)))
    : 0;

  let percentage = 0;
  if (section) {
    const sectionRect = section.getBoundingClientRect();
    const scrollableSpan = Math.max(1, sectionRect.height - viewport.height);
    percentage = Math.min(1, Math.max(0, (viewport.top - sectionRect.top) / scrollableSpan));
  } else {
    const maxScroll = getMaxScroll();
    percentage = maxScroll > 0 ? Math.min(1, Math.max(0, getScrollY() / maxScroll)) : 0;
  }

  return {
    kind: 'novel',
    percentage,
    anchorIndex,
    offsetRatio,
  };
};

const measureNovelPosition = () => {
  pendingNovelPosition = measurePositionInSection(getActiveSectionElement());
  chapterPositions.set(activeChapterId.value, { ...pendingNovelPosition });
};

const reachedChapterEnd = ref(false);
watch(chapterId, () => {
  reachedChapterEnd.value = false;
});
const classificationScene = computed(() =>
  resolveReaderClassificationScene(
    chapters.value,
    chapterId.value,
    chapterData.value?.work.serialStatus,
  ),
);

const loadPrevNovelChapter = async () => {
  if (loadingPrevChapter.value) return;
  const upcoming = upcomingPrependChapter.value;
  if (!upcoming) return;
  if (loadedChapters.value.some((item) => item.chapterId === upcoming.id)) return;

  const expectedRouteId = routeChapterId.value;
  const expectedAnchorId = firstLoadedChapterId.value;
  loadingPrevChapter.value = true;
  prevChapterError.value = false;
  try {
    const fetched = await fetchChapterContentClientCached(upcoming.id, () =>
      publicApi.chapters.getContent({ params: { id: upcoming.id } }),
    );
    if (routeChapterId.value !== expectedRouteId) return;
    if (activeChapterId.value !== expectedAnchorId) return;
    if (fetched.contentType !== ContentType.Novel || buildNovelBlocks(fetched).length === 0) {
      prevChapterError.value = true;
      return;
    }
    if (!loadedChapters.value.some((item) => item.chapterId === fetched.chapterId)) {
      loadedChapters.value = [fetched, ...loadedChapters.value].slice(0, MAX_ALIVE_NOVEL_CHAPTERS);
    }
  } catch {
    if (routeChapterId.value === expectedRouteId) {
      prevChapterError.value = true;
    }
  } finally {
    if (routeChapterId.value === expectedRouteId) {
      loadingPrevChapter.value = false;
    }
  }
};

const loadNextNovelChapter = async () => {
  if (loadingNextChapter.value) return;
  const upcoming = upcomingAppendChapter.value;
  if (!upcoming) return;
  if (loadedChapters.value.some((item) => item.chapterId === upcoming.id)) return;

  const expectedRouteId = routeChapterId.value;
  const expectedAnchorId = lastLoadedChapterId.value;
  loadingNextChapter.value = true;
  nextChapterError.value = false;
  try {
    const fetched = await fetchChapterContentClientCached(upcoming.id, () =>
      publicApi.chapters.getContent({ params: { id: upcoming.id } }),
    );
    if (routeChapterId.value !== expectedRouteId) return;
    if (activeChapterId.value !== expectedAnchorId) return;
    if (fetched.contentType !== ContentType.Novel || buildNovelBlocks(fetched).length === 0) {
      nextChapterError.value = true;
      return;
    }
    if (!loadedChapters.value.some((item) => item.chapterId === fetched.chapterId)) {
      loadedChapters.value = [...loadedChapters.value, fetched].slice(-MAX_ALIVE_NOVEL_CHAPTERS);
    }
  } catch {
    if (routeChapterId.value === expectedRouteId) {
      nextChapterError.value = true;
    }
  } finally {
    if (routeChapterId.value === expectedRouteId) {
      loadingNextChapter.value = false;
    }
  }
};

const checkNovelBoundaryTriggers = (
  activeSegmentIndex: number,
  activeSection: HTMLElement | null,
) => {
  if (
    isLoading.value ||
    loadFailed.value ||
    isRestoringProgress.value ||
    isWindowAdjusting.value ||
    !activeSection
  ) {
    return;
  }
  const viewport = getViewportMetrics();
  const rect = activeSection.getBoundingClientRect();

  if (
    hasMoreNextChapters.value &&
    !loadingNextChapter.value &&
    !nextChapterError.value &&
    shouldLoadNextNovelChapter({
      activeSegmentIndex,
      loadedSegmentCount: loadedSegments.value.length,
      sectionTop: rect.top,
      sectionBottom: rect.bottom,
      viewportTop: viewport.top,
      viewportHeight: viewport.height,
      direction: travelDirection,
      policy: preloadPolicy.value,
    })
  ) {
    void loadNextNovelChapter();
  }

  if (
    hasMorePrevChapters.value &&
    !loadingPrevChapter.value &&
    !prevChapterError.value &&
    shouldLoadPrevNovelChapter({
      activeSegmentIndex,
      loadedSegmentCount: loadedSegments.value.length,
      sectionTop: rect.top,
      sectionBottom: rect.bottom,
      viewportTop: viewport.top,
      viewportHeight: viewport.height,
      direction: travelDirection,
      policy: preloadPolicy.value,
    })
  ) {
    void loadPrevNovelChapter();
  }
};

const syncActiveNovelChapter = () => {
  const sections = [...document.querySelectorAll<HTMLElement>('[data-novel-chapter]')];
  if (sections.length === 0) return;

  const viewport = getViewportMetrics();
  const maxScroll = getMaxScroll();
  const atScrollBottom = maxScroll <= 0 || getScrollY() >= maxScroll - BOTTOM_THRESHOLD_PX;
  const sectionRects: Array<NovelChapterSectionRect> = sections.map((section) => {
    const rect = section.getBoundingClientRect();
    return {
      chapterId: Number(section.dataset.novelChapter ?? 0),
      top: rect.top,
      bottom: rect.bottom,
    };
  });
  const currentFallback = Math.max(
    0,
    sectionRects.findIndex((item) => item.chapterId === activeChapterId.value),
  );
  const activeSegIndex = resolveActiveNovelChapterIndex({
    sectionRects,
    viewportTop: viewport.top,
    viewportHeight: viewport.height,
    atScrollBottom,
    fallbackIndex: currentFallback,
  });
  const activeSection = sections[activeSegIndex] ?? null;
  const resolvedChapterId = sectionRects[activeSegIndex]?.chapterId ?? activeChapterId.value;

  const measured = measurePositionInSection(activeSection);
  pendingNovelPosition = measured;
  chapterPositions.set(resolvedChapterId, { ...measured });

  if (resolvedChapterId > 0 && resolvedChapterId !== activeChapterId.value) {
    seamlessTransitionChapterId = resolvedChapterId;
    activeChapterId.value = resolvedChapterId;
    selectedChapterId.value = resolvedChapterId;
    if (import.meta.client) {
      window.history.replaceState(window.history.state, '', `/novel/chapter/${resolvedChapterId}`);
    }
  }

  if (activeSection) {
    const blocks = activeSection.querySelectorAll<HTMLElement>('[data-reading-block]');
    if (blocks.length > 0) {
      const lastBlock = blocks.item(blocks.length - 1);
      const end = lastBlock.getBoundingClientRect().bottom;
      const bottomBar = document.querySelector<HTMLElement>('[data-novel-bottom-bar]');
      const visibleBottom = Math.min(
        viewport.bottom,
        bottomBar?.getBoundingClientRect().top ?? viewport.bottom,
      );
      const atEnd = end <= visibleBottom;
      if (atEnd && !isLoading.value && !loadFailed.value && loadedContent.value.length > 0) {
        reachedChapterEnd.value = true;
      }
      recordProgress(atEnd);
    }
  }

  checkNovelBoundaryTriggers(activeSegIndex, activeSection);
};

const restoreNovelProgress = () => {
  if (!initialNovelPosition || loadedContent.value.length === 0) {
    isRestoringProgress.value = false;
    return;
  }

  isRestoringProgress.value = true;
  const scrollTarget = getMobileScroll() ?? window;
  const section = getActiveSectionElement();
  const anchor = (section ?? document).querySelector<HTMLElement>(
    `[data-reading-block="${initialNovelPosition.anchorIndex}"]`,
  );
  if (anchor) {
    const top =
      getScrollY() +
      anchor.getBoundingClientRect().top +
      anchor.offsetHeight * initialNovelPosition.offsetRatio -
      getNovelTopInset();
    scrollTarget.scrollTo({
      top:
        initialNovelPosition.anchorIndex === 0 && initialNovelPosition.offsetRatio === 0
          ? 0
          : Math.max(0, top),
      behavior: 'auto',
    });
  } else {
    const maxScroll = getMaxScroll();
    scrollTarget.scrollTo({
      top: maxScroll * initialNovelPosition.percentage,
      behavior: 'auto',
    });
  }

  requestAnimationFrame(() => {
    isRestoringProgress.value = false;
    lastScrollY = Math.max(0, getScrollY());
    syncActiveNovelChapter();
  });
};

let restoreTimer: ReturnType<typeof setTimeout> | undefined;

const isNovelContentReady = computed(
  () =>
    !isLoading.value &&
    !loadFailed.value &&
    loadedContent.value.length > 0 &&
    currentChapter.value.id !== 0,
);

const isSameNovelPosition = (a: NovelReadingPosition | null, b: NovelReadingPosition): boolean =>
  a !== null &&
  a.anchorIndex === b.anchorIndex &&
  Math.abs(a.offsetRatio - b.offsetRatio) < 0.001 &&
  Math.abs(a.percentage - b.percentage) < 0.001;

const applyCloudNovelRestore = async (position: NovelReadingPosition) => {
  hasRestoredNovelPosition = true;
  if (isSameNovelPosition(initialNovelPosition, position)) return;
  initialNovelPosition = { ...position };
  pendingNovelPosition = { ...position };
  isRestoringProgress.value = true;
  await nextTick();
  restoreNovelProgress();
  clearTimeout(restoreTimer);
  restoreTimer = setTimeout(restoreNovelProgress, 500);
};

const { markUserProgress } = useCloudChapterProgress({
  kind: 'novel',
  workId: computed(() => chapterData.value?.work.id ?? null),
  chapterId,
  loadedChapterId: computed(() => chapterData.value?.chapterId ?? null),
  contentReady: isNovelContentReady,
  readCurrentPosition: () => {
    if (currentChapter.value.id === 0) return null;
    if (!isRestoringProgress.value && !isWindowAdjusting.value) measureNovelPosition();
    return { ...pendingNovelPosition };
  },
  readPositionForChapter: (targetChapterId) => {
    const snapshot = chapterPositions.get(targetChapterId);
    return snapshot ? { ...snapshot } : null;
  },
  shouldSkipResetOnChapterChange: () => {
    if (
      seamlessTransitionChapterId !== null &&
      seamlessTransitionChapterId === activeChapterId.value
    ) {
      seamlessTransitionChapterId = null;
      return true;
    }
    return false;
  },
  restorePosition: applyCloudNovelRestore,
  resetLocalPosition: () => {
    clearTimeout(restoreTimer);
    restoreTimer = undefined;
    initialNovelPosition = null;
    hasRestoredNovelPosition = false;
    hasScrolledAwayFromTop = false;
    pendingNovelPosition = {
      kind: 'novel',
      percentage: 0,
      anchorIndex: 0,
      offsetRatio: 0,
    };
    if (import.meta.client) {
      isRestoringProgress.value = true;
      const scrollTarget = getMobileScroll() ?? window;
      scrollTarget.scrollTo({ top: 0, behavior: 'auto' });
      requestAnimationFrame(() => {
        isRestoringProgress.value = false;
        lastScrollY = Math.max(0, getScrollY());
      });
    } else {
      isRestoringProgress.value = false;
    }
  },
});

const handleWindowAdjustingChange = (adjusting: boolean) => {
  isWindowAdjusting.value = adjusting;
  if (!adjusting) {
    lastScrollY = Math.max(0, getScrollY());
    syncActiveNovelChapter();
  }
};

const handleNovelScroll = () => {
  if (isRestoringProgress.value || isWindowAdjusting.value || !isNovelContentReady.value) return;
  const currentY = Math.max(0, getScrollY());
  const deltaY = currentY - lastScrollY;
  lastScrollY = currentY;
  if (Math.abs(deltaY) >= SCROLL_DIRECTION_DELTA_PX) {
    travelDirection = deltaY > 0 ? 1 : -1;
  }
  // 路由切页后 Nuxt 自动回顶会触发 scrollY === 0 的 scroll 事件，正文未曾离开顶部或恢复前忽略该事件。
  if (currentY <= 0 && !hasScrolledAwayFromTop && !hasRestoredNovelPosition) return;
  if (currentY > 0) hasScrolledAwayFromTop = true;
  clearTimeout(restoreTimer);
  restoreTimer = undefined;
  initialNovelPosition = null;
  syncActiveNovelChapter();
  markUserProgress();
};

const triggerTopEdgeUpwardIntent = () => {
  if (
    isRestoringProgress.value ||
    isWindowAdjusting.value ||
    !isNovelContentReady.value ||
    !hasMorePrevChapters.value
  ) {
    return;
  }
  if (getScrollY() > 4) return;
  travelDirection = -1;
  syncActiveNovelChapter();
};

const handleWheelAtTop = (event: WheelEvent) => {
  if (event.deltaY < 0) {
    triggerTopEdgeUpwardIntent();
  }
};

const handleTouchStartAtTop = (event: TouchEvent) => {
  topEdgeTouchStartY = getScrollY() <= 4 ? (event.touches[0]?.clientY ?? null) : null;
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
  lastScrollY = Math.max(0, getScrollY());
  window.addEventListener('wheel', handleWheelAtTop, { passive: true });
  window.addEventListener('touchstart', handleTouchStartAtTop, { passive: true });
  window.addEventListener('touchmove', handleTouchMoveAtTop, { passive: true });
  window.addEventListener('touchend', handleTouchEndAtTop, { passive: true });

  watch(
    isMobile,
    (mobile) => {
      if (mobile) return;
      window.addEventListener('scroll', handleNovelScroll, { passive: true });
      onWatcherCleanup(() => window.removeEventListener('scroll', handleNovelScroll));
    },
    { immediate: true },
  );
  watch(
    () => !isLoading.value && !loadFailed.value && loadedContent.value.length > 0,
    (ready) => {
      if (ready && !initialNovelPosition) syncActiveNovelChapter();
    },
    { immediate: true, flush: 'post' },
  );
  watch(
    [preloadPolicy, hasMoreNextChapters, hasMorePrevChapters],
    () => {
      if (isNovelContentReady.value && !isRestoringProgress.value && !isWindowAdjusting.value) {
        syncActiveNovelChapter();
      }
    },
    { flush: 'post' },
  );
});

onBeforeUnmount(() => {
  clearTimeout(restoreTimer);
  window.removeEventListener('scroll', handleNovelScroll);
  window.removeEventListener('wheel', handleWheelAtTop);
  window.removeEventListener('touchstart', handleTouchStartAtTop);
  window.removeEventListener('touchmove', handleTouchMoveAtTop);
  window.removeEventListener('touchend', handleTouchEndAtTop);
});

const openSharePoster = (quote: string) => {
  const work = chapterData.value?.work;
  const chapter = currentChapter.value;
  if (!work || chapter.id === 0 || !import.meta.client) return;

  shareData.value = createNovelShareData({
    quote,
    title: work.title,
    author: work.author,
    chapterNo: chapter.sortOrder,
    chapterTitle: chapter.title,
    shareUrl: `${window.location.origin}/novel/chapter/${chapter.id}`,
  });
  isShareDialog.value = true;
  trackNovelQuoteShare(work.id, chapter.id);
};

const items = computed(() => {
  const breadcrumbItems = [
    {
      title: '小说',
      disabled: false,
      to: `/novel`,
    },
  ];

  if (chapterId.value) {
    const current = chapters.value.find((c) => c.id === chapterId.value);
    if (current) {
      breadcrumbItems.push({
        title: current.title,
        disabled: true,
        to: '',
      });
    }
  }

  return breadcrumbItems;
});

const chapterSeoTitle = computed(() => {
  if (chapterResponseStatus.value === 404) return `章节不存在 - ${siteMeta.name}`;
  const chapter = currentChapter.value;
  const work = chapterData.value?.work;
  if (!work || chapter.id === 0) return siteMeta.name;
  return `${formatChapterTitle(chapter.title, chapter.sortOrder, 'novel')} - ${work.title}`;
});
const chapterSeoDescription = computed(() => {
  const work = chapterData.value?.work;
  return work ? `${chapterSeoTitle.value}。作者：${work.author}。` : siteMeta.name;
});
const requestUrl = useRequestURL();
const firstIllustrationBlockIndex = computed(() =>
  loadedContent.value.findIndex((block) => block.type === 'img'),
);
const firstIllustrationUrl = computed(() => {
  const index = firstIllustrationBlockIndex.value;
  if (index < 0) return '';
  const block = loadedContent.value[index];
  return block?.type === 'img' ? block.url : '';
});
const illustrationOrigin = computed(() => {
  const firstUrl = firstIllustrationUrl.value;
  if (!firstUrl) return '';
  try {
    const parsed = new URL(firstUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin !== requestUrl.origin ? parsed.origin : '';
  } catch {
    return '';
  }
});

const openingPreloadIllustrationUrl = shallowRef('');
watch(routeChapterId, () => {
  openingPreloadIllustrationUrl.value = '';
});
watch(
  () =>
    firstIllustrationBlockIndex.value >= 0 &&
    firstIllustrationBlockIndex.value <= OPENING_ILLUSTRATION_PRELOAD_MAX_BLOCK_INDEX
      ? firstIllustrationUrl.value
      : '',
  (candidateUrl) => {
    // 仅锁定当前章节首次加载的开篇插画预加载链接，避免续签后高优重拉首图。
    if (!openingPreloadIllustrationUrl.value && candidateUrl) {
      openingPreloadIllustrationUrl.value = candidateUrl;
    }
  },
  { immediate: true },
);

useHead(() => {
  const preloadOpeningUrl = openingPreloadIllustrationUrl.value;
  return {
    link: [
      ...(illustrationOrigin.value
        ? [
            {
              key: 'novel-img-preconnect',
              rel: 'preconnect' as const,
              href: illustrationOrigin.value,
            },
            {
              key: 'novel-img-dns-prefetch',
              rel: 'dns-prefetch' as const,
              href: illustrationOrigin.value,
            },
          ]
        : []),
      ...(preloadOpeningUrl
        ? [
            {
              key: 'novel-opening-illustration-preload',
              rel: 'preload' as const,
              as: 'image' as const,
              href: preloadOpeningUrl,
              fetchpriority: 'high' as const,
            },
          ]
        : []),
    ],
  };
});

useRootSurfaceOverride(() =>
  chapterResponseStatus.value === 404 ? ROOT_SURFACE_PRESETS.notFound : null,
);

usePageSeo({
  indexable: false,
  title: chapterSeoTitle,
  description: chapterSeoDescription,
});
</script>

<template>
  <div :key="String(route.params.id)">
    <NotFoundState v-if="chapterResponseStatus === 404" @home="navigateTo('/novel')" />
    <MobileNovelReader
      v-else-if="isMobile"
      v-model:selected-chapter-id="selectedChapterId"
      :work-title="chapterData?.work?.title"
      :chapter-title="currentChapter.title"
      :work-id="chapterData?.work?.id"
      :work-path
      :serial-status="chapterData?.work?.serialStatus"
      :current-chapter
      :restoring-progress="isRestoringProgress"
      :window-adjusting="isWindowAdjusting"
      :loaded-content
      :segments="loadedSegments"
      :loading="isLoading"
      :load-failed
      :chapters
      :is-first-chapter
      :is-last-chapter
      :prev-chapter
      :next-chapter
      :has-prev-chapter="hasMorePrevChapters"
      :loading-prev-chapter
      :prev-chapter-error
      :prev-chapter-title="upcomingPrependChapterTitle"
      :prev-chapter-to="upcomingPrependChapterTo"
      :has-next-chapter="hasMoreNextChapters"
      :loading-next-chapter
      :next-chapter-error
      :next-chapter-title="upcomingAppendChapterTitle"
      :next-chapter-to="upcomingAppendChapterTo"
      :navigate-to-chapter
      @reading-scroll="handleNovelScroll"
      @open-theme-setting="isChangeTheme = true"
      @share-work="openWorkShare"
      @retry="retryContent"
      @share-selection="openSharePoster"
      @window-adjusting-change="handleWindowAdjustingChange"
      @retry-prev-chapter="loadPrevNovelChapter"
      @retry-next-chapter="loadNextNovelChapter"
    >
      <template #afterContent>
        <ReaderClassificationPrompt
          v-if="
            READER_CLASSIFICATION_PROMPT_ENABLED &&
            reachedChapterEnd &&
            classificationScene &&
            chapterData?.work
          "
          :work-id="chapterData.work.id"
          :chapter-id
          :scene="classificationScene"
        />
      </template>
    </MobileNovelReader>

    <DesktopNovelReader
      v-else
      :work-path
      :serial-status="chapterData?.work?.serialStatus"
      :restoring-progress="isRestoringProgress"
      :window-adjusting="isWindowAdjusting"
      :loaded-content
      :segments="loadedSegments"
      :loading="isLoading"
      :load-failed
      :chapters
      :is-first-chapter
      :is-last-chapter
      :prev-chapter
      :next-chapter
      :has-prev-chapter="hasMorePrevChapters"
      :loading-prev-chapter
      :prev-chapter-error
      :prev-chapter-title="upcomingPrependChapterTitle"
      :prev-chapter-to="upcomingPrependChapterTo"
      :has-next-chapter="hasMoreNextChapters"
      :loading-next-chapter
      :next-chapter-error
      :next-chapter-title="upcomingAppendChapterTitle"
      :next-chapter-to="upcomingAppendChapterTo"
      :current-chapter
      :breadcrumb-items="items"
      :navigate-to-chapter
      @retry="retryContent"
      @open-theme-setting="isChangeTheme = true"
      @share-selection="openSharePoster"
      @window-adjusting-change="handleWindowAdjustingChange"
      @retry-prev-chapter="loadPrevNovelChapter"
      @retry-next-chapter="loadNextNovelChapter"
    >
      <template #afterContent>
        <ReaderClassificationPrompt
          v-if="
            READER_CLASSIFICATION_PROMPT_ENABLED &&
            reachedChapterEnd &&
            classificationScene &&
            chapterData?.work
          "
          :work-id="chapterData.work.id"
          :chapter-id
          :scene="classificationScene"
        />
      </template>
    </DesktopNovelReader>

    <VDialog v-model="isChangeTheme" max-width="600" content-class="reader-settings-dialog">
      <ReaderSettings
        v-if="isChangeTheme"
        initial-tab="novel"
        closable
        @close="isChangeTheme = false"
      />
    </VDialog>

    <LazyWorkShareDialog
      v-if="workShareDetail"
      v-model="isWorkShareDialog"
      :work="workShareDetail"
      :share-url="workShareUrl"
    />

    <VDialog v-model="isShareDialog" max-width="560" scrollable>
      <LazyNovelQuoteShareCard v-if="shareData" v-bind="shareData" @close="isShareDialog = false" />
    </VDialog>
  </div>
</template>

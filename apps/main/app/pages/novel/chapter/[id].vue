<script setup lang="ts">
import {
  ContentType,
  normalizeImageResourceKey,
  resolveReaderClassificationScene,
} from '@moelian/contracts/common';
import { PublicChapterIdParamsSchema } from '@moelian/contracts/public';
import type { PublicWorkChapterItem, PublicWorkDetail } from '@moelian/contracts/public';
import type { UserReadingPosition } from '@moelian/contracts/user';
import {
  fetchChapterContentClientCached,
  prefetchNextChapter,
} from '~/lib/reader/chapter-prefetch';
import type { NovelReadingBlock } from '~/types/novel-content';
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

const route = useRoute();
const parsedParams = computed(() => PublicChapterIdParamsSchema.safeParse(route.params));
const validChapterId = computed(() => parsedParams.value.success);
const chapterId = computed(() => (parsedParams.value.success ? parsedParams.value.data.id : 0));
const publicApi = usePublicApi();
const selectedChapterId = ref<number | null>(validChapterId.value ? chapterId.value : null);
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
const openWorkShare = async () => {
  const work = chapterData.value?.work;
  if (!work || loadingWorkShare) return;
  trackWorkShare(work.id, chapterId.value);
  loadingWorkShare = true;
  try {
    workShareDetail.value = await publicApi.works.get({ params: { id: work.id } });
    workShareUrl.value = `${window.location.origin}/novel/${work.id}`;
    isWorkShareDialog.value = true;
  } catch (err: unknown) {
    tip.error(resolveOrpcErrorMessage(err, '作品分享加载失败，请重试'));
  } finally {
    loadingWorkShare = false;
  }
};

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

const NEXT_CHAPTER_PREFETCH_SCROLL_RATIO = 0.8;
const OPENING_ILLUSTRATION_PRELOAD_MAX_BLOCK_INDEX = 3;

let bypassChapterCache = false;
const {
  data: chapterResponse,
  error: chapterError,
  pending: chapterPending,
  status: chapterRequestStatus,
  refresh: refreshChapter,
} = await useAsyncData(
  () => `novel-chapter:${chapterId.value}`,
  () => {
    const bypass = bypassChapterCache;
    bypassChapterCache = false;
    return fetchChapterContentClientCached(
      chapterId.value,
      () => publicApi.chapters.getContent({ params: { id: chapterId.value } }),
      { bypassCache: bypass },
    );
  },
  { lazy: true, immediate: validChapterId.value },
);
const isLoading = computed(
  () => validChapterId.value && (chapterPending.value || chapterRequestStatus.value === 'idle'),
);
useChapterUrlRefresh({
  chapterId,
  enabled: validChapterId,
  onRefreshed: (fresh) => {
    chapterResponse.value = fresh;
  },
});
const chapterData = computed(() => chapterResponse.value ?? null);
const loadedContent = computed<Array<NovelReadingBlock>>(() => {
  const rawBlocks = chapterData.value?.novel?.blocks ?? [];
  let imageIndex = 0;
  return rawBlocks.map((block, index): NovelReadingBlock => {
    if (block.type === 'img') {
      const currentImageIndex = imageIndex;
      imageIndex += 1;
      const item: NovelReadingBlock = {
        id: `img-${currentImageIndex + 1}-${normalizeImageResourceKey(block.url)}`,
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
      id: `text-${index}`,
      type: 'text',
      content: block.content,
    };
  });
});
const chapterResponseStatus = computed(() => {
  if (!validChapterId.value) return 404;
  if (chapterData.value && chapterData.value.contentType !== ContentType.Novel) return 404;
  return getWorkDetailStatus(Boolean(chapterData.value), chapterError.value, isLoading.value);
});
const isRateLimited = computed(
  () => !isLoading.value && !chapterData.value && isRateLimitedError(chapterError.value),
);
const rateLimitRetryAfter = computed(() => extractRetryAfterSeconds(chapterError.value));
const rateLimitScope = computed(() => extractRateLimitScope(chapterError.value));
const loadFailed = computed(
  () =>
    !isLoading.value &&
    chapterResponseStatus.value !== 404 &&
    !isRateLimited.value &&
    (chapterResponseStatus.value !== 200 || loadedContent.value.length === 0),
);

const { recordProgress } = useChapterAnalytics(() => {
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
});

const retryContent = async () => {
  if (isLoading.value) return;
  bypassChapterCache = true;
  await refreshChapter();
};

watch(selectedChapterId, (id) => {
  if (id && id !== chapterId.value) {
    void navigateTo(`/novel/chapter/${id}`);
  }
});

const chapters = computed<Array<PublicWorkChapterItem>>(() =>
  (chapterData.value?.chapters ?? []).slice(),
);

const currentChapter = computed(
  () =>
    chapters.value.find((c) => c.id === chapterId.value) ?? {
      id: 0,
      sortOrder: 0,
      title: '正在加载',
    },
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
const getNovelTopInset = () => {
  const area = getMobileScroll();
  if (area) return area.getBoundingClientRect().top;
  const bar = document.querySelector<HTMLElement>('[data-novel-top-bar]');
  return bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
};

const measureNovelPosition = () => {
  const maxScroll = getMaxScroll();
  const percentage = maxScroll > 0 ? Math.min(1, Math.max(0, getScrollY() / maxScroll)) : 0;
  const blocks = [...document.querySelectorAll<HTMLElement>('[data-reading-block]')];
  const anchor =
    blocks.find((element) => element.getBoundingClientRect().bottom > getNovelTopInset()) ??
    blocks.at(-1);
  const anchorIndex = Number(anchor?.dataset.readingBlock ?? 0);
  const rect = anchor?.getBoundingClientRect();
  const offsetRatio = rect
    ? Math.min(1, Math.max(0, (getNovelTopInset() - rect.top) / Math.max(1, rect.height)))
    : 0;

  pendingNovelPosition = {
    kind: 'novel',
    percentage,
    anchorIndex,
    offsetRatio,
  };
};

const reachedChapterEnd = ref(false);
const shouldPrefetchNext = ref(false);
watch(chapterId, () => {
  reachedChapterEnd.value = false;
  shouldPrefetchNext.value = false;
});
const classificationScene = computed(() =>
  resolveReaderClassificationScene(
    chapters.value,
    chapterId.value,
    chapterData.value?.work.serialStatus,
  ),
);

const checkNextChapterPrefetch = () => {
  if (
    shouldPrefetchNext.value ||
    isLoading.value ||
    loadFailed.value ||
    loadedContent.value.length === 0
  ) {
    return;
  }
  const maxScroll = getMaxScroll();
  if (
    reachedChapterEnd.value ||
    maxScroll <= 0 ||
    getScrollY() / maxScroll >= NEXT_CHAPTER_PREFETCH_SCROLL_RATIO
  ) {
    shouldPrefetchNext.value = true;
  }
};

const recordNovelEnd = () => {
  const lastBlock = document.querySelector<HTMLElement>(
    `[data-reading-block="${loadedContent.value.length - 1}"]`,
  );
  if (lastBlock) {
    const end = lastBlock.getBoundingClientRect().bottom;
    const viewportBottom = getMobileScroll()?.getBoundingClientRect().bottom ?? window.innerHeight;
    const bottomBar = document.querySelector<HTMLElement>('[data-novel-bottom-bar]');
    const visibleBottom = Math.min(
      viewportBottom,
      bottomBar?.getBoundingClientRect().top ?? viewportBottom,
    );
    const atEnd = end <= visibleBottom;
    if (atEnd && !isLoading.value && !loadFailed.value && loadedContent.value.length > 0) {
      reachedChapterEnd.value = true;
    }
    recordProgress(atEnd);
  }
  checkNextChapterPrefetch();
};

const restoreNovelProgress = () => {
  if (!initialNovelPosition || loadedContent.value.length === 0) {
    isRestoringProgress.value = false;
    return;
  }

  isRestoringProgress.value = true;
  const scrollTarget = getMobileScroll() ?? window;
  const anchor = document.querySelector<HTMLElement>(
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
    checkNextChapterPrefetch();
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
    if (!isRestoringProgress.value) measureNovelPosition();
    return { ...pendingNovelPosition };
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
      });
    } else {
      isRestoringProgress.value = false;
    }
  },
});

const handleNovelScroll = () => {
  if (isRestoringProgress.value || !isNovelContentReady.value) return;
  const currentY = getScrollY();
  // 路由切页后 Nuxt 自动回顶会触发 scrollY === 0 的 scroll 事件，正文未曾离开顶部或恢复前忽略该事件。
  if (currentY <= 0 && !hasScrolledAwayFromTop && !hasRestoredNovelPosition) return;
  if (currentY > 0) hasScrolledAwayFromTop = true;
  clearTimeout(restoreTimer);
  restoreTimer = undefined;
  initialNovelPosition = null;
  recordNovelEnd();
  markUserProgress();
};

onMounted(() => {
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
      if (ready && !initialNovelPosition) recordNovelEnd();
    },
    { immediate: true, flush: 'post' },
  );
  watch(
    [shouldPrefetchNext, reachedChapterEnd, nextChapter, preloadPolicy],
    ([readyToPrefetch, atEnd, upcoming, policy]) => {
      if ((!readyToPrefetch && !atEnd) || !upcoming || !policy.allowChapterPrefetch) return;
      void prefetchNextChapter(upcoming.id, () =>
        publicApi.chapters.getContent({ params: { id: upcoming.id } }),
      );
    },
    { immediate: true, flush: 'post' },
  );
});

onBeforeUnmount(() => {
  clearTimeout(restoreTimer);
  window.removeEventListener('scroll', handleNovelScroll);
});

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

const navigateToChapter = (chapter: PublicWorkChapterItem) => {
  void navigateTo(`/novel/chapter/${chapter.id}`);
};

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
    shareUrl: `${window.location.origin}${route.fullPath}`,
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
watch(chapterId, () => {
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

useRootSurfaceOverride(() => {
  if (chapterResponseStatus.value === 404) return ROOT_SURFACE_PRESETS.notFound;
  if (isRateLimited.value) return ROOT_SURFACE_PRESETS.networkError;
  return null;
});

usePageSeo({
  indexable: false,
  title: chapterSeoTitle,
  description: chapterSeoDescription,
});
</script>

<template>
  <div :key="String(route.params.id)">
    <NotFoundState v-if="chapterResponseStatus === 404" @home="navigateTo('/novel')" />
    <RateLimitState
      v-else-if="isRateLimited"
      fullscreen
      :retry-after-seconds="rateLimitRetryAfter"
      :scope="rateLimitScope"
      :retrying="isLoading"
      home-label="返回小说书架"
      @retry="retryContent"
      @home="navigateTo('/novel')"
    />
    <MobileNovelReader
      v-else-if="isMobile"
      v-model:selected-chapter-id="selectedChapterId"
      :work-title="chapterData?.work?.title"
      :chapter-title="currentChapter.title"
      :work-id="chapterData?.work?.id"
      :restoring-progress="isRestoringProgress"
      :loaded-content
      :loading="isLoading"
      :load-failed
      :chapters
      :is-first-chapter
      :is-last-chapter
      :prev-chapter
      :next-chapter
      :navigate-to-chapter
      @reading-scroll="handleNovelScroll"
      @open-theme-setting="isChangeTheme = true"
      @share-work="openWorkShare"
      @retry="retryContent"
      @share-selection="openSharePoster"
    >
      <template #afterContent>
        <ReaderClassificationPrompt
          v-if="reachedChapterEnd && classificationScene && chapterData?.work"
          :work-id="chapterData.work.id"
          :chapter-id
          :scene="classificationScene"
        />
      </template>
    </MobileNovelReader>

    <DesktopNovelReader
      v-else
      v-model:selected-chapter-id="selectedChapterId"
      :restoring-progress="isRestoringProgress"
      :loaded-content
      :loading="isLoading"
      :load-failed
      :chapters
      :is-first-chapter
      :is-last-chapter
      :prev-chapter
      :next-chapter
      :current-chapter
      :breadcrumb-items="items"
      :navigate-to-chapter
      @retry="retryContent"
      @open-theme-setting="isChangeTheme = true"
      @share-selection="openSharePoster"
    >
      <template #afterContent>
        <ReaderClassificationPrompt
          v-if="reachedChapterEnd && classificationScene && chapterData?.work"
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

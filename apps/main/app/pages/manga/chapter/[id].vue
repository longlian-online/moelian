<script setup lang="ts">
import { ContentType, resolveReaderClassificationScene } from '@moelian/contracts/common';
import { PublicChapterIdParamsSchema } from '@moelian/contracts/public';
import type { PublicWorkDetail } from '@moelian/contracts/public';
import type { ReadingGuideMode } from '~/lib/preferences';
import {
  fetchChapterContentClientCached,
  prefetchNextChapter,
} from '~/lib/reader/chapter-prefetch';
import { isMatchingChapterPosition } from '~/lib/shelf/format';

defineOptions({
  name: 'MangaChapterReaderPage',
});

definePageMeta({
  layout: 'reader',
  key: (route) => route.path,
  readerTheme: 'manga',
});
const route = useRoute();
const parsedParams = computed(() => PublicChapterIdParamsSchema.safeParse(route.params));
const validChapterId = computed(() => parsedParams.value.success);
const chapterId = computed(() => (parsedParams.value.success ? parsedParams.value.data.id : 0));
const publicApi = usePublicApi();
let bypassChapterCache = false;
const { data, error, status, refresh } = await useAsyncData(
  () => `manga-chapter:${chapterId.value}`,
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
const retryChapterLoad = () => {
  bypassChapterCache = true;
  void refresh();
};
useChapterUrlRefresh({
  chapterId,
  enabled: validChapterId,
  onRefreshed: (fresh) => {
    data.value = fresh;
  },
});
const SINGLE_PREFETCH_LEAD_PAGES = 3;
const DOUBLE_PREFETCH_LEAD_PAGES = 4;

const chapter = computed(() => data.value ?? undefined);
const sortedPages = computed(() =>
  resolveSortedMangaPages(chapter.value?.manga?.pages, chapter.value?.manga?.urls),
);
const totalPageCount = computed(() => sortedPages.value.length);
const loading = computed(
  () => validChapterId.value && (status.value === 'idle' || status.value === 'pending'),
);
const chapterStatus = computed(() => {
  if (!validChapterId.value) return 404;
  if (chapter.value && chapter.value.contentType !== ContentType.Manga) return 404;
  const responseStatus = getWorkDetailStatus(Boolean(chapter.value), error.value, loading.value);
  return responseStatus === 200 && !loading.value && !totalPageCount.value ? 404 : responseStatus;
});
useRootSurfaceOverride(() => {
  if (loading.value || chapterStatus.value === 200) return null;
  return chapterStatus.value === 404
    ? ROOT_SURFACE_PRESETS.notFound
    : ROOT_SURFACE_PRESETS.networkError;
});

const { isMobile } = useDevice();
const preloadPolicy = useReaderPreloadPolicy();
const topVisible = ref(false);
const readerMenu = ref(false);
const boundaryMessage = ref('');
const chapterEndVisible = ref(false);
watch(readerMenu, (open) => {
  if (open) return;
  topVisible.value = false;
  boundaryMessage.value = '';
});
const settingsOpen = ref(false);
const shareOpen = ref(false);
watch(
  [settingsOpen, shareOpen],
  ([settings, share]) => {
    // 切换阅读模式会重建底部菜单；先收起，避免新菜单遮罩盖住当前弹窗。
    if (settings || share) readerMenu.value = false;
  },
  { flush: 'sync' },
);
const shareWork = ref<PublicWorkDetail | null>(null);
const shareUrl = ref('');
const chapterWork = computed(() => chapter.value?.work);
const workPath = computed(() => (chapterWork.value ? `/manga/${chapterWork.value.id}` : '/manga'));
const tip = useTip();
const { trackWorkShare } = useAnalytics();
let sharing = false;
const openShare = async () => {
  if (sharing || !chapterWork.value) return;
  sharing = true;
  trackWorkShare(chapterWork.value.id, chapterId.value);
  try {
    shareWork.value = await publicApi.works.get({ params: { id: chapterWork.value.id } });
    shareUrl.value = new URL(workPath.value, window.location.origin).href;
    shareOpen.value = true;
  } catch {
    tip.error('分享信息加载失败，请重试');
  } finally {
    sharing = false;
  }
};
const toggleFullscreen = () => {
  if (!document.fullscreenElement) {
    void document.documentElement.requestFullscreen();
  } else {
    void document.exitFullscreen();
  }
};

const { recordProgress } = useChapterAnalytics(() => {
  const loaded = chapter.value;
  if (!loaded || !totalPageCount.value) return undefined;
  return { chapterId: loaded.chapterId, workId: loaded.work.id };
});

const chapters = computed(() => chapter.value?.chapters ?? []);

const currentChapterIndex = computed(() =>
  chapters.value.findIndex((c) => c.id === chapterId.value),
);
const previousChapter = computed(() =>
  currentChapterIndex.value > 0 ? chapters.value[currentChapterIndex.value - 1] : undefined,
);
const nextChapter = computed(() =>
  currentChapterIndex.value >= 0 ? chapters.value[currentChapterIndex.value + 1] : undefined,
);

const showPageBoundary = (edge: 'start' | 'end') => {
  const index = currentChapterIndex.value;
  if (edge === 'start') {
    boundaryMessage.value = index === 0 ? '已经是第一章的第一页了' : '已经是本章的第一页了';
  } else {
    const isLastChapter = index >= 0 && index === chapters.value.length - 1;
    boundaryMessage.value = isLastChapter ? '已经是最后一章的最后一页了' : '已经是本章的最后一页了';
  }
  readerMenu.value = true;
};

const settingsStore = useSettingsStore();
const { pageLayout, scrollDirection, readingMode, seenReadingGuides } = storeToRefs(settingsStore);

const doublePageActive = computed(() => pageLayout.value && !isMobile.value);
const verticalReader = computed(() => !doublePageActive.value && !scrollDirection.value);
const readingGuideMode = computed<ReadingGuideMode>(() => {
  if (doublePageActive.value) return 'double';
  return verticalReader.value ? 'vertical' : 'horizontal';
});
const hasSeenReadingGuide = computed(() =>
  seenReadingGuides.value.includes(readingGuideMode.value),
);
const showReadingGuide = computed({
  get: () => !settingsOpen.value && !shareOpen.value && !hasSeenReadingGuide.value,
  set: (visible) => {
    if (!visible && !hasSeenReadingGuide.value) {
      settingsStore.markReadingGuideSeen(readingGuideMode.value);
    }
  },
});

provideMangaReaderContext({
  readerMenu,
  boundaryMessage,
  chapterEndVisible,
  toggleFullscreen,
  topVisible,
  chapterId,
  doublePageActive,
  scrollDirection,
  readingMode,
});

// 双页模式仅支持横向翻页，启用时锁定横向滚动。
watch(
  pageLayout,
  (newVal) => {
    if (newVal) scrollDirection.value = true;
  },
  { immediate: true },
);

const currentChapter = computed(() => chapters.value[currentChapterIndex.value]);

const authStore = useUserAuthStore();
const shelfStore = useUserShelfStore();

const resolveCloudMangaPageIndex = (workId: number | undefined): number | null => {
  if (!authStore.isLoggedIn || !workId) return null;
  const cached = shelfStore.getCachedProgress(workId);
  return isMatchingChapterPosition(cached, chapterId.value, 'manga')
    ? cached.position.pageIndex
    : null;
};

const initialPageIndex = ref(resolveCloudMangaPageIndex(chapterWork.value?.id) ?? 0);
const readerRestoreKey = ref(0);
const currentPageIndex = ref(initialPageIndex.value);

const { markUserProgress } = useCloudChapterProgress({
  kind: 'manga',
  workId: computed(() => chapterWork.value?.id ?? null),
  chapterId,
  loadedChapterId: computed(() => chapter.value?.chapterId ?? null),
  contentReady: computed(() => totalPageCount.value > 0 && Boolean(currentChapter.value)),
  readCurrentPosition: () => {
    const totalPages = totalPageCount.value;
    if (!currentChapter.value || totalPages === 0) return null;
    const clampedPage = Math.min(Math.max(0, Math.floor(currentPageIndex.value)), totalPages - 1);
    return { kind: 'manga', pageIndex: clampedPage, totalPages };
  },
  restorePosition: (position) => {
    const clamped = Math.min(
      Math.max(0, position.pageIndex),
      Math.max(0, totalPageCount.value - 1),
    );
    if (clamped !== currentPageIndex.value) {
      initialPageIndex.value = clamped;
      currentPageIndex.value = clamped;
      readerRestoreKey.value += 1;
    }
  },
  resetLocalPosition: () => {
    if (initialPageIndex.value !== 0 || currentPageIndex.value !== 0) {
      initialPageIndex.value = 0;
      currentPageIndex.value = 0;
      readerRestoreKey.value += 1;
    }
  },
});

const savePageProgress = (pageIndex: number) => {
  const changed = pageIndex !== currentPageIndex.value;
  currentPageIndex.value = pageIndex;
  if (changed) {
    markUserProgress();
  }
};

const reachedChapterEnd = ref(false);
const classificationDismissed = ref(false);
watch(chapterId, () => {
  reachedChapterEnd.value = false;
  classificationDismissed.value = false;
  chapterEndVisible.value = false;
});
watch(verticalReader, (vertical) => {
  if (vertical) chapterEndVisible.value = false;
});
const classificationScene = computed(() =>
  resolveReaderClassificationScene(
    chapters.value,
    chapterId.value,
    chapterWork.value?.serialStatus,
  ),
);
const isAtChapterEnd = computed(
  () =>
    totalPageCount.value > 0 &&
    isMangaChapterEnd(currentPageIndex.value, totalPageCount.value, doublePageActive.value),
);
const showFloatingClassification = computed(
  () =>
    !verticalReader.value &&
    !chapterEndVisible.value &&
    reachedChapterEnd.value &&
    isAtChapterEnd.value &&
    !classificationDismissed.value &&
    !readerMenu.value &&
    !settingsOpen.value &&
    !shareOpen.value &&
    !showReadingGuide.value &&
    Boolean(classificationScene.value && chapterWork.value),
);

onMounted(() => {
  watch(
    [currentPageIndex, totalPageCount, doublePageActive, hasSeenReadingGuide],
    ([pageIndex, count, doublePage, guideSeen]) => {
      if (guideSeen && count) {
        const atEnd = isMangaChapterEnd(pageIndex, count, doublePage);
        if (atEnd) reachedChapterEnd.value = true;
        recordProgress(atEnd);
      }
    },
    { immediate: true, flush: 'post' },
  );
  watch(
    [currentPageIndex, totalPageCount, doublePageActive, nextChapter, preloadPolicy],
    ([pageIndex, count, doublePage, upcoming, policy]) => {
      if (!upcoming || count === 0 || !policy.allowChapterPrefetch) return;
      const prefetchLeadPages = doublePage
        ? DOUBLE_PREFETCH_LEAD_PAGES
        : SINGLE_PREFETCH_LEAD_PAGES;
      const lastVisiblePageIndex = doublePage ? Math.min(count - 1, pageIndex + 1) : pageIndex;
      if (lastVisiblePageIndex < count - prefetchLeadPages) return;
      void prefetchNextChapter(upcoming.id, () =>
        publicApi.chapters.getContent({ params: { id: upcoming.id } }),
      );
    },
    { immediate: true, flush: 'post' },
  );
});

const chapterSeoTitle = computed(() => {
  if (chapterStatus.value === 404) return `章节不存在 - ${siteMeta.name}`;
  const activeChapter = currentChapter.value;
  const work = chapterWork.value;
  if (!activeChapter || !work) return siteMeta.name;
  return `${formatChapterTitle(activeChapter.title, activeChapter.sortOrder, 'manga')} - ${work.title}`;
});
const chapterSeoDescription = computed(() => {
  const work = chapterWork.value;
  return work ? `${chapterSeoTitle.value}。作者：${work.author}。` : siteMeta.name;
});
const requestUrl = useRequestURL();
const imageOrigin = computed(() => {
  const firstUrl = sortedPages.value[0]?.url;
  if (!firstUrl) return '';
  try {
    const parsed = new URL(firstUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin !== requestUrl.origin ? parsed.origin : '';
  } catch {
    return '';
  }
});

const initialPreloadPageUrl = shallowRef('');
watch(chapterId, () => {
  initialPreloadPageUrl.value = '';
});
watch(
  () => sortedPages.value[initialPageIndex.value]?.url ?? sortedPages.value[0]?.url ?? '',
  (candidateUrl) => {
    // 仅锁定当前章节首次加载的预加载链接，避免长时阅读续签时高优重拉已翻过的首屏页。
    if (!initialPreloadPageUrl.value && candidateUrl) {
      initialPreloadPageUrl.value = candidateUrl;
    }
  },
  { immediate: true },
);

useHead(() => {
  const targetPageUrl = initialPreloadPageUrl.value;
  return {
    link: [
      ...(imageOrigin.value
        ? [
            { key: 'manga-img-preconnect', rel: 'preconnect' as const, href: imageOrigin.value },
            {
              key: 'manga-img-dns-prefetch',
              rel: 'dns-prefetch' as const,
              href: imageOrigin.value,
            },
          ]
        : []),
      ...(targetPageUrl
        ? [
            {
              key: 'manga-initial-page-preload',
              rel: 'preload' as const,
              as: 'image' as const,
              href: targetPageUrl,
              fetchpriority: 'high' as const,
            },
          ]
        : []),
    ],
  };
});

usePageSeo({
  indexable: false,
  title: chapterSeoTitle,
  description: chapterSeoDescription,
});
</script>

<template>
  <div v-if="loading" class="manga-chapter-loading">
    <MangaPageSkeleton />
  </div>
  <NotFoundState v-else-if="chapterStatus === 404" @home="navigateTo('/manga')" />
  <template v-else-if="chapterStatus === 200">
    <Transition name="reader-top">
      <VContainer
        v-if="topVisible || readerMenu || showReadingGuide"
        tag="header"
        class="manga-reader-top manga-reader-frame"
        :class="{
          'manga-reader-frame--double': doublePageActive,
          'manga-reader-top--behind-dialog': settingsOpen || shareOpen || showReadingGuide,
        }"
      >
        <VBtn icon="mdi:chevron-left" variant="text" :to="workPath" aria-label="返回作品详情" />
        <div class="manga-reader-title">{{ chapterWork?.title }}</div>
        <div class="manga-reader-tools">
          <VBtn
            icon="mdi:cog-outline"
            variant="text"
            aria-label="阅读设置"
            @click="settingsOpen = true"
          />
          <VBtn
            icon="mdi:share-variant-outline"
            variant="text"
            aria-label="分享作品"
            @click="openShare"
          />
        </div>
      </VContainer>
    </Transition>
    <VDialog v-model="settingsOpen" max-width="600" content-class="reader-settings-dialog">
      <ReaderSettings closable @close="settingsOpen = false" />
    </VDialog>
    <LazyWorkShareDialog v-if="shareWork" v-model="shareOpen" :work="shareWork" :share-url />
    <MangaReadingGuide
      v-model="showReadingGuide"
      :vertical="verticalReader"
      :right-to-left="readingMode"
      :double-page="doublePageActive"
    />
    <div :key="`${String(route.params.id)}:${readerRestoreKey}`" class="manga-reader-surface">
      <MangaDoublePageReader
        v-if="doublePageActive"
        :chapters
        :pages="sortedPages"
        :initial-page-index
        @progress-change="savePageProgress"
        @page-boundary="showPageBoundary"
      >
        <template #chapterEnd="{ backToLastPage }">
          <div class="manga-chapter-end-section manga-chapter-end-section--slide">
            <ReaderClassificationPrompt
              v-if="
                reachedChapterEnd && !classificationDismissed && classificationScene && chapterWork
              "
              :work-id="chapterWork.id"
              :chapter-id
              :scene="classificationScene"
              @dismiss="classificationDismissed = true"
            />
            <ReaderChapterEnd
              content-type="manga"
              :current-chapter
              :next-chapter
              :prev-chapter="previousChapter"
              :serial-status="chapterWork?.serialStatus"
              :work-path
              show-back-to-last-page
              show-open-menu
              menu-label="阅读菜单"
              @back-to-last-page="backToLastPage"
              @open-menu="readerMenu = true"
            />
          </div>
        </template>
      </MangaDoublePageReader>
      <MangaVerticalReader
        v-if="!doublePageActive && !scrollDirection"
        :chapters
        :pages="sortedPages"
        :initial-page-index
        @progress-change="savePageProgress"
      >
        <template #chapterEnd>
          <div class="manga-chapter-end-section">
            <ReaderClassificationPrompt
              v-if="
                reachedChapterEnd && !classificationDismissed && classificationScene && chapterWork
              "
              :work-id="chapterWork.id"
              :chapter-id
              :scene="classificationScene"
              @dismiss="classificationDismissed = true"
            />
            <ReaderChapterEnd
              content-type="manga"
              :current-chapter
              :next-chapter
              :prev-chapter="previousChapter"
              :serial-status="chapterWork?.serialStatus"
              :work-path
              show-open-menu
              menu-label="阅读菜单"
              @open-menu="readerMenu = true"
            />
          </div>
        </template>
      </MangaVerticalReader>
      <MangaSinglePageReader
        v-if="!doublePageActive && scrollDirection"
        :chapters
        :pages="sortedPages"
        :initial-page-index
        @progress-change="savePageProgress"
        @page-boundary="showPageBoundary"
      >
        <template #chapterEnd="{ backToLastPage }">
          <div class="manga-chapter-end-section manga-chapter-end-section--slide">
            <ReaderClassificationPrompt
              v-if="
                reachedChapterEnd && !classificationDismissed && classificationScene && chapterWork
              "
              :work-id="chapterWork.id"
              :chapter-id
              :scene="classificationScene"
              @dismiss="classificationDismissed = true"
            />
            <ReaderChapterEnd
              content-type="manga"
              :current-chapter
              :next-chapter
              :prev-chapter="previousChapter"
              :serial-status="chapterWork?.serialStatus"
              :work-path
              show-back-to-last-page
              show-open-menu
              menu-label="阅读菜单"
              @back-to-last-page="backToLastPage"
              @open-menu="readerMenu = true"
            />
          </div>
        </template>
      </MangaSinglePageReader>
      <div
        v-if="showFloatingClassification && classificationScene && chapterWork"
        class="manga-classification-floating manga-reader-frame"
        :class="{ 'manga-reader-frame--double': doublePageActive }"
      >
        <ReaderClassificationPrompt
          compact
          :work-id="chapterWork.id"
          :chapter-id
          :scene="classificationScene"
          @dismiss="classificationDismissed = true"
        />
      </div>
    </div>
  </template>
  <NetworkErrorState
    v-else
    message="获取章节内容失败，请稍后重试。"
    home-label="返回漫画书架"
    @retry="retryChapterLoad"
    @home="navigateTo('/manga')"
  />
</template>

<style scoped>
.manga-chapter-loading {
  position: relative;
  min-height: 100dvh;
}
.manga-reader-top {
  position: fixed;
  inset: 0 0 auto;
  z-index: 1100;
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr) 88px;
  align-items: center;
  padding: calc(8px + env(safe-area-inset-top)) 8px 8px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
}
.manga-reader-top--behind-dialog {
  z-index: 990;
}
.manga-reader-top .v-btn {
  width: 40px;
  height: 40px;
}
.manga-reader-tools {
  display: flex;
  justify-content: flex-end;
}
.reader-top-enter-active,
.reader-top-leave-active {
  transition:
    transform 0.2s ease,
    opacity 0.2s ease;
}
.reader-top-enter-from,
.reader-top-leave-to {
  transform: translateY(-100%);
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .reader-top-enter-active,
  .reader-top-leave-active {
    transition: none;
  }
}
.manga-reader-title {
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.manga-chapter-end-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  padding: 24px 16px calc(40px + env(safe-area-inset-bottom));
}
.manga-chapter-end-section--slide {
  max-width: 520px;
  padding: 0;
}
.manga-classification-floating {
  position: fixed;
  left: 50%;
  bottom: calc(12px + env(safe-area-inset-bottom));
  z-index: 950;
  max-width: calc(100% - 24px);
  transform: translateX(-50%);
}
</style>

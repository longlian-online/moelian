<script setup lang="ts">
import { ContentType, resolveReaderClassificationScene } from '@moelian/contracts/common';
import { PublicChapterIdParamsSchema } from '@moelian/contracts/public';
import type { PublicWorkDetail } from '@moelian/contracts/public';

defineOptions({
  name: 'MangaChapterReaderPage',
});

definePageMeta({
  key: (route) => route.path,
  hideFooter: true,
  readerTheme: 'manga',
  baseNav: true,
});
const route = useRoute();
const parsedParams = computed(() => PublicChapterIdParamsSchema.safeParse(route.params));
const validChapterId = computed(() => parsedParams.value.success);
const chapterId = computed(() => (parsedParams.value.success ? parsedParams.value.data.id : 0));
const publicApi = usePublicApi();
const { data, error, status, refresh } = await useAsyncData(
  () => `manga-chapter:${chapterId.value}`,
  () => publicApi.chapters.getContent({ params: { id: chapterId.value } }),
  { lazy: true, immediate: validChapterId.value },
);
const chapter = computed(() => data.value ?? undefined);
const chapterList = computed(() => chapter.value?.manga?.urls ?? []);
const loading = computed(
  () => validChapterId.value && (status.value === 'idle' || status.value === 'pending'),
);
const chapterStatus = computed(() => {
  if (!validChapterId.value) return 404;
  if (chapter.value && chapter.value.contentType !== ContentType.Manga) return 404;
  const responseStatus = getWorkDetailStatus(Boolean(chapter.value), error.value, loading.value);
  return responseStatus === 200 && !loading.value && !chapterList.value.length
    ? 404
    : responseStatus;
});
const requestEvent = useRequestEvent();
if (import.meta.server && requestEvent) {
  watch(chapterStatus, (code) => setResponseStatus(requestEvent, code), { immediate: true });
}

const { isMobile } = useDevice();
const topVisible = ref(false);
const readerMenu = ref(false);
const boundaryMessage = ref('');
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
const { $tip } = useNuxtApp();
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
    $tip('分享信息加载失败，请重试', { color: 'error' });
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

provide('mangaReaderMenu', readerMenu);
provide('mangaReaderBoundaryMessage', boundaryMessage);
provide('mangaReaderFullscreen', toggleFullscreen);
provide('mangaReaderTopVisible', topVisible);
provide('mangaReaderChapterId', chapterId);

const { recordProgress } = useChapterAnalytics(() => {
  const loaded = chapter.value;
  if (!loaded || !chapterList.value.length) return undefined;
  return { chapterId: loaded.chapterId, workId: loaded.work.id };
});

const chapters = computed(() => chapter.value?.chapters ?? []);

const sortedUrls = computed(() => sortUrlArrayByFilenameNaturalOrder([...chapterList.value]));

const currentChapterIndex = computed(() =>
  chapters.value.findIndex((c) => c.id === chapterId.value),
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
const { pageLayout, scrollDirection, readingMode } = storeToRefs(settingsStore);

const doublePageActive = computed(() => pageLayout.value && !isMobile.value);
const verticalReader = computed(() => !doublePageActive.value && !scrollDirection.value);
type ReadingGuideMode = 'vertical' | 'horizontal' | 'double';
const readingGuideMode = computed<ReadingGuideMode>(() => {
  if (doublePageActive.value) return 'double';
  return verticalReader.value ? 'vertical' : 'horizontal';
});
const seenReadingGuides = useCookie<Array<ReadingGuideMode>>('manga-reading-guides', {
  default: () => [],
  maxAge: 60 * 60 * 24 * 365,
});
const hasSeenReadingGuide = computed(() =>
  seenReadingGuides.value.includes(readingGuideMode.value),
);
const showReadingGuide = computed({
  get: () => !settingsOpen.value && !shareOpen.value && !hasSeenReadingGuide.value,
  set: (visible) => {
    if (!visible && !hasSeenReadingGuide.value) {
      seenReadingGuides.value = [...seenReadingGuides.value, readingGuideMode.value];
    }
  },
});

const readerWidth = computed(() =>
  isMobile.value ? '100%' : doublePageActive.value ? '80%' : '50%',
);
provide('mangaReaderWidth', readerWidth);

provide('pageLayout', doublePageActive);
provide('scrollDirection', scrollDirection);
provide('readingMode', readingMode);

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
  if (
    cached?.chapterAvailable &&
    cached.chapterId === chapterId.value &&
    cached.position.kind === 'manga'
  ) {
    return cached.position.pageIndex;
  }
  return null;
};

const initialPageIndex = ref(resolveCloudMangaPageIndex(chapterWork.value?.id) ?? 0);
const readerRestoreKey = ref(0);
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const currentPageIndex = ref(initialPageIndex.value);
let cloudSyncReady = false;
let userHasNavigated = false;

const persistPageProgress = (flushCloud = false, keepalive = false) => {
  if (!authStore.isLoggedIn || !cloudSyncReady) return;
  if (!currentChapter.value || !sortedUrls.value.length) return;
  const workId = chapterWork.value?.id;
  if (!workId) return;
  const totalPages = sortedUrls.value.length;
  const clampedPage = Math.min(Math.max(0, Math.floor(currentPageIndex.value)), totalPages - 1);
  const payload = {
    chapterId: chapterId.value,
    position: { kind: 'manga' as const, pageIndex: clampedPage, totalPages },
  };
  if (flushCloud) {
    void shelfStore.upsertHistory(workId, payload, keepalive ? { keepalive: true } : undefined);
  } else {
    shelfStore.scheduleHistorySync(workId, payload);
  }
};

const savePageProgress = (pageIndex: number) => {
  if (pageIndex !== currentPageIndex.value) {
    userHasNavigated = true;
    cloudSyncReady = true;
  }
  currentPageIndex.value = pageIndex;
  if (!authStore.isLoggedIn || !cloudSyncReady) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(persistPageProgress, 400, false);
};

const handlePageHide = () => {
  persistPageProgress(true, true);
};

const reachedChapterEnd = ref(false);
const classificationDismissed = ref(false);
watch(chapterId, () => {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  reachedChapterEnd.value = false;
  classificationDismissed.value = false;
  cloudSyncReady = false;
  userHasNavigated = false;
  initialPageIndex.value = 0;
  currentPageIndex.value = 0;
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
    sortedUrls.value.length > 0 &&
    isMangaChapterEnd(currentPageIndex.value, sortedUrls.value.length, doublePageActive.value),
);
const showFloatingClassification = computed(
  () =>
    !verticalReader.value &&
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
  window.addEventListener('pagehide', handlePageHide);
  let restoredKey = '';
  watch(
    [
      () => authStore.loading,
      () => authStore.user?.id ?? null,
      () => chapterWork.value?.id ?? null,
      () => chapterId.value,
      () => chapter.value?.chapterId ?? null,
      () => sortedUrls.value.length,
    ],
    async ([authLoading, userId, workId, targetChapterId, loadedChapterId, urlCount]) => {
      if (
        authLoading ||
        userId === null ||
        !workId ||
        loadedChapterId !== targetChapterId ||
        urlCount === 0 ||
        !currentChapter.value
      ) {
        return;
      }
      const key = `${userId}:${workId}:${targetChapterId}`;
      if (restoredKey === key) return;
      restoredKey = key;

      const cachedPage = resolveCloudMangaPageIndex(workId);
      if (cachedPage !== null) {
        const clamped = Math.min(Math.max(0, cachedPage), Math.max(0, urlCount - 1));
        if (!userHasNavigated && clamped !== currentPageIndex.value) {
          initialPageIndex.value = clamped;
          currentPageIndex.value = clamped;
          readerRestoreKey.value += 1;
        }
        cloudSyncReady = true;
        persistPageProgress(false);
        return;
      }

      const state = await shelfStore.fetchWorkState(workId);
      if (
        authStore.user?.id !== userId ||
        chapterWork.value?.id !== workId ||
        chapterId.value !== targetChapterId
      ) {
        return;
      }
      // 网络异常或代次取消时 fetchWorkState 返回 null，保持 cloudSyncReady=false 避免第 0 页覆盖云端进度。
      if (!state) return;
      if (
        !userHasNavigated &&
        state.readingProgress?.chapterAvailable &&
        state.readingProgress.chapterId === targetChapterId &&
        state.readingProgress.position.kind === 'manga'
      ) {
        const clamped = Math.min(
          Math.max(0, state.readingProgress.position.pageIndex),
          Math.max(0, sortedUrls.value.length - 1),
        );
        if (clamped !== currentPageIndex.value) {
          initialPageIndex.value = clamped;
          currentPageIndex.value = clamped;
          readerRestoreKey.value += 1;
        }
      }
      cloudSyncReady = true;
      persistPageProgress(false);
    },
    { immediate: true },
  );
  watch(
    [currentPageIndex, sortedUrls, doublePageActive, hasSeenReadingGuide],
    ([pageIndex, urls, doublePage, guideSeen]) => {
      if (guideSeen && urls.length) {
        const atEnd = isMangaChapterEnd(pageIndex, urls.length, doublePage);
        if (atEnd) reachedChapterEnd.value = true;
        recordProgress(atEnd);
      }
    },
    { immediate: true, flush: 'post' },
  );
});
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', handlePageHide);
  if (saveTimer) clearTimeout(saveTimer);
  persistPageProgress(true);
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
useSeoMeta({
  robots: () =>
    chapterStatus.value === 200 ? 'index, follow, max-image-preview:large' : 'noindex, follow',
  title: () => chapterSeoTitle.value,
  description: () => chapterSeoDescription.value,
  ogTitle: () => chapterSeoTitle.value,
  ogDescription: () => chapterSeoDescription.value,
});
</script>

<template>
  <div v-if="loading" class="manga-chapter-loading">
    <MangaPageSkeleton />
  </div>
  <NotFoundState v-else-if="chapterStatus === 404" @home="navigateTo('/manga')" />
  <ClientOnly v-else-if="chapterStatus === 200">
    <template #fallback>
      <div class="manga-chapter-loading"><MangaPageSkeleton /></div>
    </template>
    <Transition name="reader-top">
      <v-container
        v-if="topVisible || readerMenu || showReadingGuide"
        tag="header"
        class="manga-reader-top"
        :class="{
          'manga-reader-top--behind-dialog': settingsOpen || shareOpen || showReadingGuide,
        }"
        :fluid="isMobile"
        :width="readerWidth"
      >
        <v-btn icon="mdi-chevron-left" variant="text" :to="workPath" aria-label="返回作品详情" />
        <div class="manga-reader-title">{{ chapterWork?.title }}</div>
        <div class="manga-reader-tools">
          <v-btn
            icon="mdi-cog-outline"
            variant="text"
            aria-label="阅读设置"
            @click="settingsOpen = true"
          />
          <v-btn
            icon="mdi-share-variant-outline"
            variant="text"
            aria-label="分享作品"
            @click="openShare"
          />
        </div>
      </v-container>
    </Transition>
    <v-dialog v-model="settingsOpen" max-width="600" content-class="reader-settings-dialog">
      <ReaderSettings closable @close="settingsOpen = false" />
    </v-dialog>
    <WorkShareDialog v-model="shareOpen" :work="shareWork" :share-url />
    <MangaReadingGuide
      v-model="showReadingGuide"
      :vertical="verticalReader"
      :right-to-left="readingMode"
      :width="readerWidth"
    />
    <div :key="`${String($route.params.id)}:${readerRestoreKey}`" class="manga-reader-surface">
      <TwoPageReader
        v-if="doublePageActive"
        :data="chapterList"
        :chapters
        :sorted-urls
        :initial-page-index
        @progress-change="savePageProgress"
        @page-boundary="showPageBoundary"
      />
      <OnePageReader
        v-if="!doublePageActive && !scrollDirection"
        :data="chapterList"
        :chapters
        :sorted-urls
        :initial-page-index
        @progress-change="savePageProgress"
      >
        <template #chapterEnd>
          <div
            v-if="
              reachedChapterEnd && !classificationDismissed && classificationScene && chapterWork
            "
            class="manga-classification-inline"
          >
            <ReaderClassificationPrompt
              :work-id="chapterWork.id"
              :chapter-id
              :scene="classificationScene"
              @dismiss="classificationDismissed = true"
            />
          </div>
        </template>
      </OnePageReader>
      <SinglePageReader
        v-if="!doublePageActive && scrollDirection"
        :data="chapterList"
        :chapters
        :sorted-urls
        :initial-page-index
        @progress-change="savePageProgress"
        @page-boundary="showPageBoundary"
      />
      <div
        v-if="showFloatingClassification && classificationScene && chapterWork"
        class="manga-classification-floating"
        :style="{ width: readerWidth }"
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
  </ClientOnly>
  <NetworkErrorState
    v-else
    message="获取章节内容失败，请稍后重试。"
    home-label="返回漫画书架"
    @retry="refresh()"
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
.manga-classification-inline {
  padding: 4px 12px 28px;
}
.manga-classification-floating {
  position: fixed;
  left: 50%;
  bottom: calc(12px + env(safe-area-inset-bottom));
  z-index: 950;
  max-width: calc(100vw - 24px);
  transform: translateX(-50%);
}
</style>

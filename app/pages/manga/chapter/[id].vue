<script setup lang="ts">
import type { WorkContentRes, WorkDetailRes } from '#shared/dto/web/work';
import { resolveReaderClassificationScene } from '#shared/readerClassification';
import type { ApiResponse } from '#shared/types/api';

defineOptions({
  name: 'MangaChapterReaderPage',
});

definePageMeta({
  key: (route) => route.path,
  hideFooter: true, // 告诉路由隐藏页脚
  readerTheme: 'manga', //漫画阅读器
  baseNav: true,
});
const route = useRoute();
const chapterId = computed(() => Number(route.params.id));
const validChapterId =
  /^\d+$/.test(String(route.params.id)) && chapterId.value > 0 && chapterId.value <= 2_147_483_647;
const { data, error, status, refresh } = await useFetch<ApiResponse<WorkContentRes>>(
  `/api/web/work/chapter/${chapterId.value}/content`,
  { lazy: true, immediate: validChapterId },
);
const chapter = computed(() => (data.value?.code === 0 ? data.value.data : undefined));
const chapterList = computed(() => chapter.value?.manga?.urls ?? []);
const loading = computed(
  () => validChapterId && (status.value === 'idle' || status.value === 'pending'),
);
const chapterStatus = computed(() => {
  if (!validChapterId) return 404;
  const responseStatus = getWorkDetailStatus(data.value, error.value, loading.value);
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
const shareWork = ref<WorkDetailRes | null>(null);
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
    const response = await $fetch<{ code: number; data?: WorkDetailRes }>(
      `/api/web/work/${chapterWork.value.id}`,
    );
    if (response.code !== 0 || !response.data) throw new Error('作品详情加载失败');
    shareWork.value = response.data;
    shareUrl.value = new URL(workPath.value, window.location.origin).href;
    shareOpen.value = true;
  } catch {
    $tip('分享信息加载失败，请重试', { color: 'error' });
  } finally {
    sharing = false;
  }
};
/** 切换全屏（公共逻辑） */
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

/** 按文件名自然排序后的图片 URL 列表（公共逻辑） */
const sortedUrls = computed(() => sortUrlArrayByFilenameNaturalOrder([...chapterList.value]));

/** 当前章节在章节列表中的索引 */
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
// 使用 storeToRefs 来解构 state 属性，同时保持响应式
const { pageLayout, scrollDirection, readingMode } = storeToRefs(settingsStore);

const verticalReader = computed(() => !pageLayout.value && !scrollDirection.value);
type ReadingGuideMode = 'vertical' | 'horizontal' | 'double';
const readingGuideMode = computed<ReadingGuideMode>(() => {
  if (pageLayout.value) return 'double';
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

const readerWidth = computed(() => (isMobile ? '100%' : pageLayout.value ? '80%' : '50%'));
provide('mangaReaderWidth', readerWidth);

provide('pageLayout', pageLayout);
provide('scrollDirection', scrollDirection);
provide('readingMode', readingMode);

/** 双页模式时强制锁定为左右滚动（公共逻辑） */
watch(
  pageLayout,
  (newVal) => {
    if (newVal) scrollDirection.value = true;
  },
  { immediate: true },
);

// 动态设置页面标题
const currentChapter = computed(() => chapters.value[currentChapterIndex.value]);

const { getProgress, saveMangaProgress } = useReadingProgress();
const savedProgress = getProgress('manga', chapterId.value);
const initialPageIndex = ref(
  savedProgress?.position.kind === 'manga' ? savedProgress.position.pageIndex : 0,
);
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const currentPageIndex = ref(initialPageIndex.value);

const persistPageProgress = () => {
  if (!currentChapter.value || !sortedUrls.value.length) return;
  saveMangaProgress({
    chapterId: chapterId.value,
    chapterNo: currentChapter.value.no,
    pageIndex: currentPageIndex.value,
    totalPages: sortedUrls.value.length,
  });
};

const savePageProgress = (pageIndex: number) => {
  currentPageIndex.value = pageIndex;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(persistPageProgress, 400);
};

const handlePageHide = () => persistPageProgress();

const reachedChapterEnd = ref(false);
const classificationDismissed = ref(false);
watch(chapterId, () => {
  reachedChapterEnd.value = false;
  classificationDismissed.value = false;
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
    isMangaChapterEnd(currentPageIndex.value, sortedUrls.value.length, pageLayout.value),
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
  watch(
    [currentPageIndex, sortedUrls, pageLayout, hasSeenReadingGuide],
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
  persistPageProgress();
});

const chapterSeoTitle = computed(() => {
  const activeChapter = currentChapter.value;
  const work = chapterWork.value;
  if (!activeChapter || !work) return 'moelian';
  return `${formatChapterTitle(activeChapter.title, activeChapter.no, 'manga')} - ${work.title}`;
});
const chapterSeoDescription = computed(() => {
  const work = chapterWork.value;
  return work ? `${chapterSeoTitle.value}。作者：${work.author}。` : 'moelian';
});
useSeoMeta({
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
    <div :key="String($route.params.id)" class="manga-reader-surface">
      <!-- 双页模式 -->
      <TwoPageReader
        v-if="pageLayout"
        :data="chapterList"
        :chapters
        :sorted-urls
        :initial-page-index
        @progress-change="savePageProgress"
        @page-boundary="showPageBoundary"
      />
      <!-- 单页 上下滚动 -->
      <OnePageReader
        v-if="!pageLayout && !scrollDirection"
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
      <!-- 单页 左右滚动 -->
      <SinglePageReader
        v-if="!pageLayout && scrollDirection"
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

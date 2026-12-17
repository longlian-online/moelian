<script setup lang="ts">
import { ContentType, resolveReaderClassificationScene } from '@moelian/contracts/common';
import { PublicChapterIdParamsSchema } from '@moelian/contracts/public';
import type { PublicWorkChapterItem, PublicWorkDetail } from '@moelian/contracts/public';
import type { UserReadingPosition } from '@moelian/contracts/user';
import type { NovelReadingBlock } from '~/types/novel-content';
import type { NovelShareData } from '~/utils/novelShare';

type NovelReadingPosition = Extract<UserReadingPosition, { kind: 'novel' }>;

defineOptions({
  name: 'NovelChapterReaderPage',
});

definePageMeta({
  key: (route) => route.path,
  readerTheme: 'novel',
  baseNav: true,
  hideFooter: true,
});

const route = useRoute();
const parsedParams = computed(() => PublicChapterIdParamsSchema.safeParse(route.params));
const validChapterId = computed(() => parsedParams.value.success);
const chapterId = computed(() => (parsedParams.value.success ? parsedParams.value.data.id : 0));
const publicApi = usePublicApi();
const selectedChapterId = ref<number | null>(validChapterId.value ? chapterId.value : null);
const isNavbarVisible = inject<Ref<boolean> | undefined>('isNavbarVisible', undefined);
const { isMobile } = useDevice();
const isChangeTheme = ref(false);
const isShareDialog = ref(false);
const isWorkShareDialog = ref(false);
const workShareDetail = ref<PublicWorkDetail | null>(null);
const workShareUrl = ref('');
const { $tip } = useNuxtApp();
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
  } catch {
    $tip('作品分享加载失败，请重试', { color: 'error' });
  } finally {
    loadingWorkShare = false;
  }
};

const shareData = ref<NovelShareData | null>(null);
const quoteShareCardRef = useTemplateRef<{ generateCard: () => Promise<void> }>(
  'quoteShareCardRef',
);
const authStore = useUserAuthStore();
const shelfStore = useUserShelfStore();
let initialNovelPosition: NovelReadingPosition | null = null;
const isRestoringProgress = ref(false);
let progressSaveTimer: ReturnType<typeof setTimeout> | null = null;
let cloudSyncReady = false;
let userHasScrolled = false;
let pendingNovelPosition: NovelReadingPosition = {
  kind: 'novel',
  percentage: 0,
  anchorIndex: 0,
  offsetRatio: 0,
};

const {
  data: chapterResponse,
  error: chapterError,
  pending: chapterPending,
  status: chapterRequestStatus,
  refresh: refreshChapter,
} = await useAsyncData(
  () => `novel-chapter:${chapterId.value}`,
  () => publicApi.chapters.getContent({ params: { id: chapterId.value } }),
  { lazy: true, immediate: validChapterId.value },
);
const isLoading = computed(
  () => validChapterId.value && (chapterPending.value || chapterRequestStatus.value === 'idle'),
);
const chapterData = computed(() => chapterResponse.value ?? null);
const loadedContent = computed<Array<NovelReadingBlock>>(() => {
  const rawBlocks = chapterData.value?.novel?.blocks ?? [];
  let imageCounter = 1;
  return rawBlocks.map((block, index): NovelReadingBlock => {
    if (block.type === 'img') {
      const currentImage = imageCounter++;
      return {
        id: `img-${currentImage}-${block.url}`,
        type: 'img',
        url: block.url,
        label: `插画1-${currentImage}`,
      };
    }
    return {
      id: `text-${index}`,
      type: 'text',
      content: block.content,
    };
  });
});
// 区分章节不存在与临时请求失败，便于 SSR 输出正确状态码。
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
const requestEvent = useRequestEvent();
if (import.meta.server && requestEvent) {
  watch(chapterResponseStatus, (code) => setResponseStatus(requestEvent, code), {
    immediate: true,
  });
}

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
  const percentage = maxScroll > 0 ? getScrollY() / maxScroll : 0;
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

const persistNovelProgress = (flushCloud = false, keepalive = false) => {
  if (!authStore.isLoggedIn || !cloudSyncReady) return;
  if (currentChapter.value.id === 0) return;
  const workId = chapterData.value?.work.id;
  if (!workId) return;
  const payload = {
    chapterId: chapterId.value,
    position: { ...pendingNovelPosition },
  };
  if (flushCloud) {
    void shelfStore.upsertHistory(workId, payload, keepalive ? { keepalive: true } : undefined);
  } else {
    shelfStore.scheduleHistorySync(workId, payload);
  }
};

const reachedChapterEnd = ref(false);
watch(chapterId, () => {
  if (progressSaveTimer) {
    clearTimeout(progressSaveTimer);
    progressSaveTimer = null;
  }
  clearTimeout(restoreTimer);
  reachedChapterEnd.value = false;
  isRestoringProgress.value = false;
  cloudSyncReady = false;
  userHasScrolled = false;
  initialNovelPosition = null;
  pendingNovelPosition = {
    kind: 'novel',
    percentage: 0,
    anchorIndex: 0,
    offsetRatio: 0,
  };
});
const classificationScene = computed(() =>
  resolveReaderClassificationScene(
    chapters.value,
    chapterId.value,
    chapterData.value?.work.serialStatus,
  ),
);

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
};

const handleNovelScroll = () => {
  if (isRestoringProgress.value) return;
  userHasScrolled = true;
  cloudSyncReady = true;
  recordNovelEnd();
  if (!authStore.isLoggedIn) return;
  if (progressSaveTimer) clearTimeout(progressSaveTimer);
  progressSaveTimer = setTimeout(() => {
    measureNovelPosition();
    persistNovelProgress();
  }, 400);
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
  });
};

let restoreTimer: ReturnType<typeof setTimeout> | undefined;

const flushNovelProgress = (keepalive = false) => {
  if (!isRestoringProgress.value) measureNovelPosition();
  persistNovelProgress(true, keepalive);
};

const handleNovelPageHide = () => {
  flushNovelProgress(true);
};

const applyCloudNovelRestore = async (position: NovelReadingPosition) => {
  initialNovelPosition = { ...position };
  pendingNovelPosition = { ...position };
  isRestoringProgress.value = true;
  await nextTick();
  restoreNovelProgress();
  clearTimeout(restoreTimer);
  restoreTimer = setTimeout(restoreNovelProgress, 500);
};

onMounted(() => {
  watch(
    isMobile,
    (mobile, _, onCleanup) => {
      if (mobile) return;
      window.addEventListener('scroll', handleNovelScroll, { passive: true });
      onCleanup(() => window.removeEventListener('scroll', handleNovelScroll));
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

  let restoredKey = '';
  watch(
    [
      () => authStore.loading,
      () => authStore.user?.id ?? null,
      () => chapterData.value?.work.id ?? null,
      () => chapterId.value,
      () => chapterData.value?.chapterId ?? null,
      () => !isLoading.value && !loadFailed.value && loadedContent.value.length > 0,
    ],
    async ([authLoading, userId, workId, targetChapterId, loadedChapterId, contentReady]) => {
      if (
        authLoading ||
        userId === null ||
        !workId ||
        loadedChapterId !== targetChapterId ||
        !contentReady
      ) {
        return;
      }
      const key = `${userId}:${workId}:${targetChapterId}`;
      if (restoredKey === key) return;
      restoredKey = key;

      const cached = shelfStore.getCachedProgress(workId);
      if (cached) {
        if (
          !userHasScrolled &&
          cached.chapterAvailable &&
          cached.chapterId === targetChapterId &&
          cached.position.kind === 'novel'
        ) {
          await applyCloudNovelRestore(cached.position);
        }
        cloudSyncReady = true;
        persistNovelProgress(false);
        return;
      }

      const state = await shelfStore.fetchWorkState(workId);
      if (
        authStore.user?.id !== userId ||
        chapterData.value?.work.id !== workId ||
        chapterId.value !== targetChapterId
      ) {
        return;
      }
      // 网络异常或代次取消时 fetchWorkState 返回 null，保持 cloudSyncReady=false 避免 0% 覆盖云端进度。
      if (!state) return;
      if (
        !userHasScrolled &&
        state.readingProgress?.chapterAvailable &&
        state.readingProgress.chapterId === targetChapterId &&
        state.readingProgress.position.kind === 'novel'
      ) {
        await applyCloudNovelRestore(state.readingProgress.position);
      }
      cloudSyncReady = true;
      persistNovelProgress(false);
    },
    { immediate: true, flush: 'post' },
  );
  window.addEventListener('pagehide', handleNovelPageHide);
});

onBeforeUnmount(() => {
  clearTimeout(restoreTimer);
  window.removeEventListener('scroll', handleNovelScroll);
  window.removeEventListener('pagehide', handleNovelPageHide);
  if (progressSaveTimer) clearTimeout(progressSaveTimer);
  flushNovelProgress(false);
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

watch(isShareDialog, async (visible) => {
  if (!visible || !shareData.value) return;
  await nextTick();
  await quoteShareCardRef.value?.generateCard();
});

onMounted(() => {
  if (isNavbarVisible) isNavbarVisible.value = false;
});

onUnmounted(() => {
  if (isNavbarVisible) isNavbarVisible.value = true;
});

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
useSeoMeta({
  robots: () =>
    chapterResponseStatus.value === 200
      ? 'index, follow, max-image-preview:large'
      : 'noindex, follow',
  title: () => chapterSeoTitle.value,
  description: () => chapterSeoDescription.value,
  ogTitle: () => chapterSeoTitle.value,
  ogDescription: () => chapterSeoDescription.value,
});
</script>

<template>
  <div :key="String($route.params.id)">
    <NotFoundState v-if="chapterResponseStatus === 404" @home="navigateTo('/novel')" />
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
        <ClientOnly>
          <ReaderClassificationPrompt
            v-if="reachedChapterEnd && classificationScene && chapterData?.work"
            :work-id="chapterData.work.id"
            :chapter-id
            :scene="classificationScene"
          />
        </ClientOnly>
      </template>
    </MobileNovelReader>

    <DesktopNovelReader
      v-else
      v-model:selected-chapter-id="selectedChapterId"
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
        <ClientOnly>
          <ReaderClassificationPrompt
            v-if="reachedChapterEnd && classificationScene && chapterData?.work"
            :work-id="chapterData.work.id"
            :chapter-id
            :scene="classificationScene"
          />
        </ClientOnly>
      </template>
    </DesktopNovelReader>

    <v-dialog v-model="isChangeTheme" max-width="600" content-class="reader-settings-dialog">
      <ReaderSettings
        v-if="isChangeTheme"
        initial-tab="novel"
        closable
        @close="isChangeTheme = false"
      />
    </v-dialog>

    <WorkShareDialog
      v-model="isWorkShareDialog"
      :work="workShareDetail"
      :share-url="workShareUrl"
    />

    <v-dialog v-model="isShareDialog" max-width="560" scrollable>
      <NovelQuoteShareCard
        v-if="shareData"
        ref="quoteShareCardRef"
        v-bind="shareData"
        @close="isShareDialog = false"
      />
    </v-dialog>
  </div>
</template>

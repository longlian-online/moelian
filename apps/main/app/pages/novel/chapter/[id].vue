<script setup lang="ts">
import mammoth from 'mammoth';

import type { WorkContentRes, WorkDetailChapterItem, WorkDetailRes } from '#shared/dto/web/work';
import { resolveReaderClassificationScene } from '#shared/readerClassification';
import type { ApiResponse } from '#shared/types/api';
import type { NovelShareData } from '~/utils/novelShare';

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
const chapterId = computed(() => Number(route.params.id));
const docxUrl = ref('');
const urlMap = ref<Record<string, string> | null>(null);
const rawChapters = ref<Array<WorkDetailChapterItem>>([]);
const loadedContent = ref<
  Array<{
    content: string;
    isCenter: boolean;
    type?: 'text' | 'img';
    label?: string;
  }>
>([]);
const isLoading = ref(true);
const loadFailed = ref(false);
const selectedChapterId = ref<number | null>(null);
const isNavbarVisible = inject<Ref<boolean> | undefined>('isNavbarVisible', undefined);
const { isMobile } = useDevice();
const isChangeTheme = ref(false);
const isShareDialog = ref(false);
const isWorkShareDialog = ref(false);
const workShareDetail = ref<WorkDetailRes | null>(null);
const workShareUrl = ref('');
const { $tip } = useNuxtApp();
let loadingWorkShare = false;
const openWorkShare = async () => {
  const work = chapterData.value?.work;
  if (!work || loadingWorkShare) return;
  trackWorkShare(work.id, chapterId.value);
  loadingWorkShare = true;
  try {
    const response = await $fetch<{ code: number; data?: WorkDetailRes }>(
      `/api/web/work/${work.id}`,
    );
    if (response.code !== 0 || !response.data) throw new Error('分享加载失败');
    workShareDetail.value = response.data;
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
const { getProgress, saveNovelProgress } = useReadingProgress();
const savedProgress = getProgress('novel', chapterId.value);
const initialNovelPosition =
  savedProgress?.position.kind === 'novel' ? savedProgress.position : null;
const isRestoringProgress = ref(Boolean(initialNovelPosition));
let progressSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingNovelPosition = initialNovelPosition ?? {
  kind: 'novel' as const,
  percentage: 0,
  anchorIndex: 0,
  offsetRatio: 0,
};

interface MammothMarkdownModule {
  convertToMarkdown: (
    input: { arrayBuffer: ArrayBuffer },
    options?: { styleMap?: Array<string> },
  ) => Promise<{ value: string }>;
}

const hasConvertToMarkdown = (mod: unknown): mod is MammothMarkdownModule =>
  typeof mod === 'object' &&
  mod !== null &&
  'convertToMarkdown' in mod &&
  typeof mod.convertToMarkdown === 'function';

interface NovelIndexItem {
  type: 'text' | 'img';
  content?: string;
  url?: string;
}

const isNovelIndexItem = (value: unknown): value is NovelIndexItem =>
  typeof value === 'object' &&
  value !== null &&
  'type' in value &&
  (value.type === 'text' || value.type === 'img') &&
  (!('content' in value) || value.content === undefined || typeof value.content === 'string') &&
  (!('url' in value) || value.url === undefined || typeof value.url === 'string');

const parseDocx = async (url: string) => {
  isLoading.value = true;
  loadFailed.value = false;
  loadedContent.value = [];

  try {
    // 由于 mammoth 和 fetch 是客户端 API，SSR 时不会运行
    const response = await fetch(url, {
      headers: {
        'Cache-Control': 'public, max-age=3600',
        Pragma: 'public',
      },
    });
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
    const arrayBuffer = await response.arrayBuffer();

    if (!hasConvertToMarkdown(mammoth)) {
      throw new Error('DOCX 解析器不可用');
    }
    const result = await mammoth.convertToMarkdown(
      { arrayBuffer },
      {
        styleMap: ["p[align='center'] => p[CENTER]"],
      },
    );

    loadedContent.value = processMammothOutput(result.value);
    if (!loadedContent.value.length) throw new Error('正文内容为空');
  } catch {
    loadFailed.value = true;
  } finally {
    isLoading.value = false;
  }
};

// 解析新的 urlMap 格式
const parseUrlMap = async (map: Record<string, string>) => {
  isLoading.value = true;
  loadFailed.value = false;
  loadedContent.value = [];

  try {
    const indexUrl = map.index;
    if (!indexUrl) throw new Error('未找到 index.json 地址');

    const response = await fetch(indexUrl);
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

    const rawIndexData: unknown = await response.json();
    if (!Array.isArray(rawIndexData)) throw new Error('章节索引格式无效');
    const indexData = rawIndexData.filter(isNovelIndexItem);

    let imageCounter = 1;
    loadedContent.value = indexData.map((item) => {
      if (item.type === 'img') {
        // 尝试从 urlMap 中获取真实的图片地址
        // 兼容处理：有些 index.json 可能直接存了完整 url，有些存的是 key
        let realUrl = '';
        if (item.url) {
          // 1. 尝试作为 key 从 urlMap 获取 (例如 "placeholder_1")
          realUrl = map[item.url] ?? '';

          // 2. 如果没找到，且 item.url 本身就是 http 开头的，则直接使用
          if (!realUrl && item.url.startsWith('http')) {
            realUrl = item.url;
          }
        }

        const label = `插画1-${imageCounter++}`;

        return {
          content: realUrl,
          isCenter: true,
          type: 'img' as const,
          label,
        };
      }
      return {
        content: item.content ?? '',
        isCenter: false,
        type: 'text' as const,
      };
    });
    if (!loadedContent.value.length) throw new Error('正文内容为空');
  } catch {
    loadFailed.value = true;
  } finally {
    isLoading.value = false;
  }
};

const MARKDOWN_LIST_PREFIX_RE = /^[#*-]\s*/;

const processMammothOutput = (markdown: string) => {
  const CENTER_TAG = '[CENTER]';
  const result: Array<{ content: string; isCenter: boolean }> = [];

  for (const line of markdown.split('\n')) {
    if (!line.trim()) continue;

    let content = line.trim();
    let isCenter = false;

    if (content.includes(CENTER_TAG)) {
      isCenter = true;
      content = content.replace(CENTER_TAG, '').trim();
    }

    content = content
      .replace(/(\*\*|__|\*|_)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(MARKDOWN_LIST_PREFIX_RE, '')
      .replace(/\\./g, '.')
      .replace(/\s+/g, ' ')
      .trim();

    if (content) result.push({ content, isCenter });
  }

  return result;
};

const {
  data: chapterResponse,
  error: chapterError,
  pending: chapterPending,
  status: chapterRequestStatus,
  refresh: refreshChapter,
} = await useFetch<ApiResponse<WorkContentRes>>(
  () => `/api/web/work/chapter/${chapterId.value}/content`,
  { lazy: true },
);
// 保留业务错误码，才能区分章节不存在与临时请求失败。
const chapterResponseStatus = computed(() =>
  getWorkDetailStatus(
    chapterResponse.value,
    chapterError.value,
    chapterPending.value || chapterRequestStatus.value === 'idle',
  ),
);
const chapterData = computed(() =>
  chapterResponse.value?.code === 0 ? chapterResponse.value.data : null,
);
const requestEvent = useRequestEvent();
if (import.meta.server && requestEvent) {
  watch(chapterResponseStatus, (code) => setResponseStatus(requestEvent, code), {
    immediate: true,
  });
}

watch(
  [chapterData, chapterRequestStatus],
  async ([newVal, status]) => {
    if (status === 'idle' || status === 'pending') return;
    if (newVal) {
      docxUrl.value = newVal.novel?.url ?? '';
      urlMap.value = newVal.novel?.urlMap ?? null;
      rawChapters.value = newVal.chapters;
      selectedChapterId.value = chapterId.value;

      if (import.meta.client) {
        if (urlMap.value) {
          await parseUrlMap(urlMap.value);
        } else if (docxUrl.value) {
          await parseDocx(docxUrl.value);
        } else {
          loadFailed.value = true;
          isLoading.value = false;
        }
      }
    } else {
      docxUrl.value = '';
      urlMap.value = null;
      rawChapters.value = [];
      loadedContent.value = [];
      loadFailed.value = true;
      isLoading.value = false;
    }
  },
  { immediate: true },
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

const hasChapterSource = () => Boolean(docxUrl.value || urlMap.value);

const retryContent = async () => {
  if (isLoading.value) return;
  if (urlMap.value) await parseUrlMap(urlMap.value);
  else if (docxUrl.value) await parseDocx(docxUrl.value);
  else {
    isLoading.value = true;
    loadFailed.value = false;
    try {
      await refreshChapter();
    } finally {
      if (!hasChapterSource()) {
        isLoading.value = false;
        loadFailed.value = true;
      }
    }
  }
};

watch(selectedChapterId, (id) => {
  if (id && id !== chapterId.value) {
    void navigateTo(`/novel/chapter/${id}`);
  }
});

const chapters = computed(() => rawChapters.value.slice());

const currentChapter = computed(
  () =>
    chapters.value.find((c) => c.id === chapterId.value) ?? {
      id: 0,
      no: 0,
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

const persistNovelProgress = () => {
  if (currentChapter.value.id === 0) return;
  saveNovelProgress({
    chapterId: chapterId.value,
    chapterNo: currentChapter.value.no,
    percentage: pendingNovelPosition.percentage,
    anchorIndex: pendingNovelPosition.anchorIndex,
    offsetRatio: pendingNovelPosition.offsetRatio,
  });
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
  recordNovelEnd();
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
watch(
  () => loadedContent.value.length,
  async (length) => {
    if (!length || !initialNovelPosition) return;
    await nextTick();
    restoreNovelProgress();
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(restoreNovelProgress, 500);
  },
);

const handleNovelPageHide = () => {
  if (!isRestoringProgress.value) measureNovelPosition();
  persistNovelProgress();
};

onMounted(() => {
  if (!isMobile) window.addEventListener('scroll', handleNovelScroll, { passive: true });
  watch(
    () => !isLoading.value && !loadFailed.value && loadedContent.value.length > 0,
    (ready) => {
      if (ready && !initialNovelPosition) recordNovelEnd();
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
  handleNovelPageHide();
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

const navigateToChapter = (chapter: WorkDetailChapterItem) => {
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
    chapterNo: chapter.no,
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
  if (chapterResponseStatus.value === 404) return '章节不存在 - moelian';
  const chapter = currentChapter.value;
  const work = chapterData.value?.work;
  if (!work || chapter.id === 0) return 'moelian';
  return `${formatChapterTitle(chapter.title, chapter.no, 'novel')} - ${work.title}`;
});
const chapterSeoDescription = computed(() => {
  const work = chapterData.value?.work;
  return work ? `${chapterSeoTitle.value}。作者：${work.author}。` : 'moelian';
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

<script setup lang="ts">
import { normalizeImageResourceKey } from '@moelian/contracts/common';
import type { PublicChapterMangaPage, PublicWorkChapterItem } from '@moelian/contracts/public';
import {
  buildVerticalPreloadTargets,
  computeVerticalMountedIndices,
  resolveVerticalActivePage,
} from '~/lib/manga/vertical-tracking';
import type { VerticalPageRect } from '~/lib/manga/vertical-tracking';
import { computeAnchoredScrollDelta, computeMedianAspectRatio } from '~/lib/reader/preload-policy';
import type { ReadingDirection } from '~/lib/reader/preload-policy';

const props = withDefaults(
  defineProps<{
    pages: Array<PublicChapterMangaPage>;
    chapters: Array<PublicWorkChapterItem>;
    initialPageIndex?: number;
  }>(),
  {
    initialPageIndex: 0,
  },
);

const emit = defineEmits<{
  progressChange: [pageIndex: number];
}>();
defineSlots<{ chapterEnd?(): unknown }>();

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

const chapterLength = computed(() => props.pages.length);

const { readerMenu: sheet } = useMangaReaderContext();

const currentIndex = ref(0);
const travelDirection = ref<ReadingDirection>(1);
const sheetRefs = ref<Array<HTMLElement | undefined>>([]);
// 存量老章节缺省后端尺寸时的客户端实测宽高比缓存，用于动态更新中位数估算。
const measuredRatios = ref<Record<number, number>>({});
// 超长章节仅挂载当前与前瞻窗内的 <img>，外层容器保留 aspect-ratio 占位不塌陷。
const mountedIndices = shallowRef<Set<number>>(new Set());
const isUserSliding = ref(false);
// 挂载初值即为 true，拦截续读落地前的首帧 IO 回调，防止将目标页覆盖回第 0 页。
const isRestoring = ref(true);

const intersectingIndices = new Set<number>();
const elementIndexMap = new WeakMap<Element, number>();

let observer: IntersectionObserver | null = null;
let syncFrame = 0;
let settleFrame = 0;
let restoreFrame = 0;
let lastScrollY = 0;
let disposed = false;

// 经函数读取以避开 TS 跨 await 控制流窄化误判 disposed 恒为 false。
const isDisposed = (): boolean => disposed;

const handlePageLoaded = (index: number, dimensions: { width: number; height: number }) => {
  if (isDisposed()) return;
  const page = props.pages[index];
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
        isRestoring: isRestoring.value,
      });
      if (delta !== 0) {
        window.scrollBy(0, delta);
        // 同步基准 scrollY，避免程序性补偿滚动被下一帧误判为反向阅读。
        lastScrollY = Math.max(0, window.scrollY);
      }
    });
  }
};

const loader = useReaderImageLoader(() => props.pages, {
  onPageLoaded: handlePageLoaded,
});

const chapterMedianRatio = computed(() => {
  const ratios: Array<number> = [];
  for (let index = 0; index < props.pages.length; index += 1) {
    const page = props.pages[index];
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

// 占位宽高比优先级：后端持久化宽高 > 客户端已加载实测比 > 章节动态中位数兜底。
const getPageAspectRatio = (index: number): number => {
  const page = props.pages[index];
  if (page?.width && page.height) {
    return page.width / page.height;
  }
  return measuredRatios.value[index] ?? chapterMedianRatio.value;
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
  const totalPages = chapterLength.value;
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

// rAF 节流收敛滚动/缩放/IO 信号，用 0.35*vh 重心线与触底判定替代 0.5 阈值以适配超长条漫。
const updateActivePageAndWindow = () => {
  syncFrame = 0;
  if (isDisposed() || isUserSliding.value || isRestoring.value) return;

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
    totalPages: chapterLength.value,
    atDocumentBottom,
    fallbackIndex: currentIndex.value,
  });

  syncPreloadWindow();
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
  });
};

const onSliderStart = () => {
  // 拖动滑块期间暂停调度派发，避免快速扫过中间页浪费带宽与并发槽。
  isUserSliding.value = true;
  loader.setPaused(true);
};

const onSliderEnd = (finalIndex: number) => {
  const clamped = Math.min(
    Math.max(0, Math.floor(finalIndex)),
    Math.max(0, chapterLength.value - 1),
  );
  // 松手重置顺向并先切目标窗再恢复派发，确保立即抢占落点页而非继续拉取旧窗口。
  currentIndex.value = clamped;
  travelDirection.value = 1;
  syncPreloadWindow([clamped]);
  loader.setPaused(false);
  void scrollToImage(clamped);
};

watch(currentIndex, (newIndex) => {
  // 续读恢复期屏蔽进度写回，避免初始第 0 页覆盖已保存进度；拖动期实时跟随预览定位。
  if (!isRestoring.value) emit('progressChange', newIndex);
  if (isUserSliding.value) {
    const targetElement = sheetRefs.value[newIndex];
    if (targetElement) {
      void goTo(targetElement, { duration: 0, offset: 0 });
    }
  }
});

watch(
  () => loader.policy.value,
  () => {
    // 网络或省流档位切换时按新预算重算预加载与回收窗，拖动与恢复期延后至结束时同步。
    if (!isUserSliding.value && !isRestoring.value) {
      syncPreloadWindow();
    }
  },
);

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

  // 续读恢复：先锚定初始页预加载并滚至目标，落地后延一帧放开 isRestoring 防首帧 IO 抢跑。
  const restoreInitialPosition = async () => {
    await nextTick();
    if (isDisposed()) return;
    const initialIndex = Math.min(
      Math.max(0, Math.floor(props.initialPageIndex)),
      Math.max(0, chapterLength.value - 1),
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
});
</script>

<template>
  <VContainer ref="containerRef" class="pa-0 manga-reader-frame">
    <VSheet color="transparent" @contextmenu.prevent="sheet = !sheet">
      <div
        v-for="(page, index) in props.pages"
        :key="normalizeImageResourceKey(page.url) || `page-${index}`"
        :ref="(el) => setItemRef(el, index)"
        class="manga-page-sheet"
      >
        <MangaPageImage
          :src="page.url"
          :alt="`第 ${index + 1} 页`"
          :state="loader.getPageState(index)"
          :image-element="loader.getImageElement(index)"
          :mounted="mountedIndices.has(index)"
          :aspect-ratio="getPageAspectRatio(index)"
          fit="width"
          @retry="loader.retryPage(index)"
        />
      </div>
    </VSheet>

    <slot name="chapterEnd" />

    <MangaReaderBottomSheet v-model="sheet" :chapters="props.chapters">
      <template #pageSlider>
        <VSlider
          v-model="currentIndex"
          hide-details
          :max="Math.max(0, chapterLength - 1)"
          :min="0"
          :step="1"
          thumb-label
          show-ticks
          @start="onSliderStart"
          @end="onSliderEnd"
        >
          <template #append>
            <div class="ms-2 text-body-medium">{{ currentIndex + 1 }}/{{ chapterLength }}</div>
          </template>
          <template #thumb-label>
            {{ currentIndex + 1 }}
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
</style>

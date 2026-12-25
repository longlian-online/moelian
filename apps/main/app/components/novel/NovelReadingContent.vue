<script setup lang="ts">
import { normalizeImageResourceKey } from '@moelian/contracts/common';
import {
  buildNovelIllustrationPreloadTargets,
  computeNovelIllustrationMountedIndices,
  resolveNovelFrameCardStyle,
} from '~/lib/novel/illustration-tracking';
import type { NovelIllustrationRect } from '~/lib/novel/illustration-tracking';
import { computeAnchoredScrollDelta, computeMedianAspectRatio } from '~/lib/reader/preload-policy';
import type { ReadingDirection } from '~/lib/reader/preload-policy';
import type { NovelReadingBlock } from '~/types/novel-content';

const props = defineProps<{
  loadedContent: Array<NovelReadingBlock>;
  loading?: boolean;
  loadFailed?: boolean;
  mobile?: boolean;
  restoringProgress?: boolean;
  scrollContainer?: HTMLElement | null;
}>();

const emit = defineEmits<{ retry: []; share: [quote: string] }>();

const SCROLL_DIRECTION_DELTA_PX = 4;
const FALLBACK_VIEWPORT_HEIGHT_PX = 900;

const contentBoxRef = useTemplateRef<HTMLDivElement>('contentBoxRef');

const illustrations = computed(() =>
  props.loadedContent.filter(
    (block): block is Extract<NovelReadingBlock, { type: 'img' }> => block.type === 'img',
  ),
);
const hasIllustrations = computed(() => illustrations.value.length > 0);
const illustrationsKey = computed(() =>
  illustrations.value
    .map((item) => `${item.imageIndex}:${normalizeImageResourceKey(item.url)}`)
    .join('\n'),
);

// 存量老章节缺省后端尺寸时的客户端实测宽高比缓存，用于动态中位数估算与锚点补偿。
const measuredRatios = ref<Record<number, number>>({});
const mountedIndices = shallowRef<Set<number>>(new Set());
const travelDirection = ref<ReadingDirection>(1);
const isMounted = ref(false);

const illustrationRefs = ref<Array<HTMLElement | undefined>>([]);
const intersectingIndices = new Set<number>();
const elementIndexMap = new WeakMap<Element, number>();

let observer: IntersectionObserver | null = null;
let boundScrollTarget: HTMLElement | Window | null = null;
let syncFrame = 0;
let lastScrollTop = 0;
let disposed = false;

const isDisposed = (): boolean => disposed;

const getActiveScrollContainer = (): HTMLElement | null => props.scrollContainer ?? null;

const getScrollTop = (): number => {
  const container = getActiveScrollContainer();
  if (container) return Math.max(0, container.scrollTop);
  if (!import.meta.client) return 0;
  return Math.max(0, window.scrollY);
};

const scrollByDelta = (delta: number) => {
  const container = getActiveScrollContainer();
  if (container) {
    container.scrollTop += delta;
    return;
  }
  window.scrollBy(0, delta);
};

const getViewportBounds = (): { top: number; height: number } => {
  const container = getActiveScrollContainer();
  if (container) {
    const rect = container.getBoundingClientRect();
    return {
      top: rect.top,
      height: Math.max(1, container.clientHeight || rect.height),
    };
  }
  return {
    top: 0,
    height:
      import.meta.client && window.innerHeight > 0
        ? window.innerHeight
        : FALLBACK_VIEWPORT_HEIGHT_PX,
  };
};

const findVisibleReadingAnchor = (): HTMLElement | null => {
  const box = contentBoxRef.value;
  if (!box) return null;
  const container = getActiveScrollContainer();
  const topInset = container ? container.getBoundingClientRect().top : 0;
  const blocks = box.querySelectorAll<HTMLElement>('[data-reading-block]');
  for (const el of blocks) {
    if (el.getBoundingClientRect().bottom > topInset + 1) {
      return el;
    }
  }
  return null;
};

const handleIllustrationLoaded = (index: number, dimensions: { width: number; height: number }) => {
  if (isDisposed()) return;
  const item = illustrations.value[index];
  // 后端已下发持久化宽高时首帧即由 CSS aspect-ratio 锁定高度，无需估算回填或滚动补偿。
  if (!item || (item.width && item.height)) return;
  if (dimensions.width <= 0 || dimensions.height <= 0) return;

  const anchorEl = findVisibleReadingAnchor();
  const activeTopBefore = anchorEl?.getBoundingClientRect().top;

  measuredRatios.value = {
    ...measuredRatios.value,
    [index]: dimensions.width / dimensions.height,
  };

  if (anchorEl && activeTopBefore !== undefined) {
    void nextTick(() => {
      if (isDisposed()) return;
      const delta = computeAnchoredScrollDelta({
        activeTopBefore,
        activeTopAfter: anchorEl.getBoundingClientRect().top,
        isUserSliding: false,
        isRestoring: props.restoringProgress,
      });
      if (delta !== 0) {
        scrollByDelta(delta);
        lastScrollTop = getScrollTop();
      }
    });
  }
};

const loader = useReaderImageLoader(illustrations, {
  onPageLoaded: handleIllustrationLoaded,
});

const chapterMedianRatio = computed(() => {
  const ratios: Array<number> = [];
  for (const item of illustrations.value) {
    if (item.width && item.height) {
      ratios.push(item.width / item.height);
      continue;
    }
    const measured = measuredRatios.value[item.imageIndex];
    if (measured !== undefined) {
      ratios.push(measured);
    }
  }
  return computeMedianAspectRatio(ratios);
});

const getIllustrationAspectRatio = (block: Extract<NovelReadingBlock, { type: 'img' }>): number => {
  if (block.width && block.height) {
    return block.width / block.height;
  }
  return measuredRatios.value[block.imageIndex] ?? chapterMedianRatio.value;
};

const syncPreloadWindow = () => {
  if (isDisposed() || !isMounted.value) return;
  const totalIllustrations = illustrations.value.length;
  if (totalIllustrations <= 0) {
    mountedIndices.value = new Set();
    loader.setMountedIndices(mountedIndices.value);
    loader.setTargets([]);
    return;
  }

  const viewport = getViewportBounds();
  const rects: Array<NovelIllustrationRect> = [];
  for (let index = 0; index < totalIllustrations; index += 1) {
    const el = illustrationRefs.value[index];
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    rects.push({
      index,
      top: rect.top - viewport.top,
      bottom: rect.bottom - viewport.top,
    });
  }
  if (rects.length === 0) return;

  const policy = loader.policy.value;
  const targets = buildNovelIllustrationPreloadTargets({
    rects,
    viewportHeight: viewport.height,
    direction: travelDirection.value,
    policy,
  });

  const visibleIndices = rects
    .filter((rect) => rect.bottom > 0 && rect.top < viewport.height)
    .map((rect) => rect.index);

  let anchorIndex = visibleIndices[0];
  if (anchorIndex === undefined) {
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const rect of rects) {
      const distance = Math.abs(rect.top);
      if (distance < bestDistance) {
        bestDistance = distance;
        anchorIndex = rect.index;
      }
    }
  }

  const nextMounted = computeNovelIllustrationMountedIndices({
    totalIllustrations,
    anchorIndex: anchorIndex ?? 0,
    visibleIndices,
    preloadTargetIndices: targets.map((target) => target.index),
    policy,
  });

  // 先更新挂载窗再下发目标：调度器按 mounted ∪ targets 回收缓存，逆序会误删刚入窗插画。
  mountedIndices.value = nextMounted;
  loader.setMountedIndices(nextMounted);
  loader.setTargets(targets);
};

const handleScrollFrame = () => {
  syncFrame = 0;
  if (isDisposed() || !hasIllustrations.value) return;

  const scrollTop = getScrollTop();
  const deltaY = scrollTop - lastScrollTop;
  lastScrollTop = scrollTop;
  if (Math.abs(deltaY) >= SCROLL_DIRECTION_DELTA_PX) {
    travelDirection.value = deltaY > 0 ? 1 : -1;
  }

  if (props.restoringProgress) return;
  syncPreloadWindow();
};

const scheduleSync = () => {
  if (!syncFrame && !isDisposed() && hasIllustrations.value) {
    syncFrame = requestAnimationFrame(handleScrollFrame);
  }
};

const observeElement = (el: HTMLElement, index: number) => {
  elementIndexMap.set(el, index);
  observer?.observe(el);
};

const setIllustrationRef = (el: Element | ComponentPublicInstance | null, index: number) => {
  const previous = illustrationRefs.value[index];
  if (!el) {
    if (previous) {
      observer?.unobserve(previous);
      intersectingIndices.delete(index);
      illustrationRefs.value[index] = undefined;
    }
    return;
  }
  const domEl: unknown = el instanceof Element ? el : el.$el;
  if (!(domEl instanceof HTMLElement)) return;

  if (previous && previous !== domEl) {
    observer?.unobserve(previous);
  }
  if (index >= illustrationRefs.value.length) {
    illustrationRefs.value.length = index + 1;
  }
  illustrationRefs.value[index] = domEl;
  observeElement(domEl, index);
};

const teardownTracking = () => {
  observer?.disconnect();
  observer = null;
  if (boundScrollTarget) {
    boundScrollTarget.removeEventListener('scroll', scheduleSync);
    boundScrollTarget = null;
  }
  if (import.meta.client) {
    window.removeEventListener('resize', scheduleSync);
  }
  if (syncFrame) {
    cancelAnimationFrame(syncFrame);
    syncFrame = 0;
  }
  intersectingIndices.clear();
};

const setupTracking = () => {
  teardownTracking();
  if (isDisposed() || !isMounted.value || !hasIllustrations.value) {
    mountedIndices.value = new Set();
    loader.setMountedIndices(mountedIndices.value);
    loader.setTargets([]);
    return;
  }

  const container = getActiveScrollContainer();
  lastScrollTop = getScrollTop();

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
      root: container,
      threshold: 0,
      rootMargin: '0px',
    },
  );

  for (let index = 0; index < illustrationRefs.value.length; index += 1) {
    const el = illustrationRefs.value[index];
    if (el) observeElement(el, index);
  }

  boundScrollTarget = container ?? window;
  boundScrollTarget.addEventListener('scroll', scheduleSync, { passive: true });
  window.addEventListener('resize', scheduleSync, { passive: true });

  void nextTick(() => {
    if (!isDisposed() && !props.restoringProgress) {
      syncPreloadWindow();
    }
  });
};

watch(illustrationsKey, () => {
  measuredRatios.value = {};
  intersectingIndices.clear();
  travelDirection.value = 1;
  if (isMounted.value) {
    setupTracking();
  }
});

watch(
  () => props.scrollContainer,
  () => {
    if (isMounted.value && hasIllustrations.value) {
      setupTracking();
    }
  },
);

watch(
  () => props.restoringProgress,
  (restoring, previous) => {
    if (!restoring && previous && isMounted.value && hasIllustrations.value) {
      lastScrollTop = getScrollTop();
      syncPreloadWindow();
    }
  },
);

watch(
  () => loader.policy.value,
  () => {
    if (isMounted.value && hasIllustrations.value && !props.restoringProgress) {
      syncPreloadWindow();
    }
  },
);

onMounted(() => {
  isMounted.value = true;
  if (hasIllustrations.value) {
    setupTracking();
  }
});

onBeforeUnmount(() => {
  disposed = true;
  teardownTracking();
});
</script>

<template>
  <NovelSelectionShare @share="emit('share', $event)">
    <div
      ref="contentBoxRef"
      class="content-box"
      :class="{
        'content-box--loading': loading,
        'novel-content--mobile': mobile,
      }"
      :aria-busy="loading"
    >
      <NetworkErrorState
        v-if="loadFailed && !loading"
        @retry="emit('retry')"
        @home="navigateTo('/novel')"
      />
      <NovelContentSkeleton v-else-if="loading" />
      <div
        v-for="(block, index) in loadedContent"
        :key="block.id"
        :data-reading-block="index"
        class="novel-reading-block"
      >
        <template v-if="block.type === 'img'">
          <div :class="['d-flex flex-column align-center w-100', mobile ? 'my-6' : 'my-8']">
            <VCard
              :ref="(el) => setIllustrationRef(el, block.imageIndex)"
              elevation="4"
              :class="['lily-frame', mobile ? 'pa-2 rounded-lg' : 'pa-3 rounded-xl']"
              :style="
                resolveNovelFrameCardStyle({
                  width: block.width,
                  height: block.height,
                  mobile,
                })
              "
            >
              <NovelIllustrationImage
                :src="block.url"
                :alt="block.label"
                :state="loader.getPageState(block.imageIndex)"
                :image-element="loader.getImageElement(block.imageIndex)"
                :mounted="mountedIndices.has(block.imageIndex)"
                :aspect-ratio="getIllustrationAspectRatio(block)"
                @retry="loader.retryPage(block.imageIndex)"
              />
            </VCard>
            <div :class="['lily-label-container d-flex align-center', mobile ? 'mt-3' : 'mt-4']">
              <svg
                class="lily-icon"
                viewBox="0 0 100 100"
                :width="mobile ? 16 : 20"
                :height="mobile ? 16 : 20"
              >
                <path d="M50 10 C60 40 90 50 50 90 C10 50 40 40 50 10" fill="#ff6b9d" />
              </svg>
              <span v-if="block.label" :class="['lily-text', mobile ? 'mx-2' : 'mx-3']">{{
                block.label
              }}</span>
              <svg
                class="lily-icon"
                viewBox="0 0 100 100"
                :width="mobile ? 16 : 20"
                :height="mobile ? 16 : 20"
                style="transform: scaleX(-1)"
              >
                <path d="M50 10 C60 40 90 50 50 90 C10 50 40 40 50 10" fill="#ff6b9d" />
              </svg>
            </div>
          </div>
        </template>
        <template v-else>
          <p class="my-content">
            <span>{{ block.content }}</span>
          </p>
        </template>
      </div>
    </div>
  </NovelSelectionShare>
</template>

<style scoped>
.content-box p {
  text-indent: 2em;
  margin-bottom: 1.5em;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.lily-frame {
  background-color: #fff0f5;
  border: 4px solid #ff6b9d;
  border-radius: 12px;
  box-shadow: 0 4px 15px rgba(255, 107, 157, 0.3);
  position: relative;
  overflow: hidden;
}

.lily-label-container {
  max-width: 100%;
}

.lily-text {
  color: #ff6b9d !important;
  font-weight: 600;
  letter-spacing: 1px;
  font-size: 0.875rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.lily-icon {
  opacity: 0.6;
  flex-shrink: 0;
}

.my-content span {
  background-image: linear-gradient(orange, orange);
  background-repeat: no-repeat;
  background-size: 0% 2px;
  background-position: right bottom;
  transition: background-size 1s ease-out;
}

.my-content span:hover {
  background-size: 100% 2px;
  background-position: left bottom;
  transition: background-size 1s ease-out;
}

.content-box {
  position: relative;
  min-height: 70vh;
  width: 100%;
  min-width: 0;
  max-width: 100%;
}

.novel-reading-block {
  min-width: 0;
  max-width: 100%;
  opacity: 1;
  animation: novel-content-reveal 0.35s ease both;
}

@keyframes novel-content-reveal {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.content-box--loading .novel-reading-block {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .novel-reading-block {
    animation: none;
  }
}

.novel-content--mobile .lily-frame {
  border-width: 3px;
  box-shadow: 0 3px 12px rgba(255, 107, 157, 0.25);
}

.novel-content--mobile .lily-text {
  font-size: 0.75rem;
  letter-spacing: normal;
}
.novel-content--mobile .lily-icon {
  opacity: 1;
}
</style>

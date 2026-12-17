<script setup lang="ts">
import type { PublicChapterMangaPage, PublicWorkChapterItem } from '@moelian/contracts/public';
import { computeMedianAspectRatio } from '~/lib/manga/preload-policy';
import {
  buildVerticalPreloadTargets,
  computeScrollAnchorDelta,
  computeVerticalMountedIndices,
  resolveVerticalActivePage,
} from '~/lib/manga/vertical-tracking';
import type { VerticalPageRect } from '~/lib/manga/vertical-tracking';

const propsList = withDefaults(
  defineProps<{
    data: Array<string>;
    chapters: Array<PublicWorkChapterItem>;
    sortedUrls?: Array<string>;
    pages?: Array<PublicChapterMangaPage>;
    initialPageIndex?: number;
  }>(),
  {
    sortedUrls: () => [],
    pages: () => [],
    initialPageIndex: 0,
  },
);

const emit = defineEmits<{
  progressChange: [pageIndex: number];
}>();
defineSlots<{ chapterEnd?(): unknown }>();

const BOTTOM_THRESHOLD_PX = 24;
const SCROLL_DIRECTION_DELTA_PX = 4;

const { isMobile } = useDevice();

const sortedPages = computed<Array<PublicChapterMangaPage>>(() => {
  if (propsList.pages.length > 0) {
    return propsList.pages;
  }
  return resolveSortedMangaPages(
    undefined,
    propsList.sortedUrls.length > 0 ? propsList.sortedUrls : propsList.data,
  );
});

const chapterLength = computed(() => sortedPages.value.length);

const sheet = inject<Ref<boolean>>('mangaReaderMenu', ref(false));
const currentIndex = ref(0);
const scrollDirection = ref<1 | -1>(1);
const sheetRefs = ref<Array<HTMLElement | undefined>>([]);
const containerRef = useTemplateRef<{ $el?: unknown }>('containerRef');
const measuredRatios = ref<Record<number, number>>({});
const mountedIndices = shallowRef<Set<number>>(new Set());
const goTo = useVGoTo();
const isUserSliding = ref(false);
const isRestoring = ref(true);

const intersectingIndices = new Set<number>();
const elementIndexMap = new WeakMap<Element, number>();
let observer: IntersectionObserver | null = null;
let syncFrame = 0;
let lastScrollY = 0;

const loader = useMangaImageLoader(sortedPages);

const chapterMedianRatio = computed(() => {
  const ratios: Array<number> = [];
  for (let index = 0; index < sortedPages.value.length; index += 1) {
    const page = sortedPages.value[index];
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

const getPageAspectRatio = (index: number): number => {
  const page = sortedPages.value[index];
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
  if (typeof window === 'undefined') return 720;
  return isMobile.value ? window.innerWidth : Math.round(window.innerWidth * 0.5);
};

const estimatePageHeight = (index: number): number => {
  const el = sheetRefs.value[index];
  if (el && el.clientHeight > 0) {
    return el.clientHeight;
  }
  return getContainerWidth() / getPageAspectRatio(index);
};

const syncPreloadWindow = (overrideVisible?: Array<number>) => {
  const totalPages = chapterLength.value;
  if (totalPages <= 0) {
    mountedIndices.value = new Set();
    loader.setMountedIndices(mountedIndices.value);
    loader.setTargets([]);
    return;
  }

  const visibleIndices =
    overrideVisible ?? [...intersectingIndices].toSorted((left, right) => left - right);
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 900;
  const policy = loader.policy.value;

  const targets = buildVerticalPreloadTargets({
    visibleIndices,
    currentIndex: currentIndex.value,
    totalPages,
    direction: scrollDirection.value,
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

  mountedIndices.value = nextMounted;
  loader.setMountedIndices(nextMounted);
  loader.setTargets(targets);
};

const updateActivePageAndWindow = () => {
  syncFrame = 0;
  if (isUserSliding.value) return;

  const y = Math.max(0, window.scrollY);
  const deltaY = y - lastScrollY;
  lastScrollY = y;
  if (Math.abs(deltaY) >= SCROLL_DIRECTION_DELTA_PX) {
    scrollDirection.value = deltaY > 0 ? 1 : -1;
  }

  const viewportHeight = window.innerHeight;
  const docHeight = document.documentElement.scrollHeight;
  const atDocumentBottom = docHeight > 0 && y + viewportHeight >= docHeight - BOTTOM_THRESHOLD_PX;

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

  if (!isRestoring.value) {
    const resolved = resolveVerticalActivePage({
      pageRects,
      viewportHeight,
      totalPages: chapterLength.value,
      atDocumentBottom,
      fallbackIndex: currentIndex.value,
    });
    currentIndex.value = resolved;
  }

  syncPreloadWindow();
};

const scheduleSync = () => {
  if (!syncFrame) {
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

const handlePageLoaded = (
  index: number,
  payload: { width: number; height: number; decoded: boolean },
) => {
  const page = sortedPages.value[index];
  const hasKnownApiDimensions = Boolean(page?.width && page.height);

  if (!hasKnownApiDimensions && payload.width > 0 && payload.height > 0) {
    const el = sheetRefs.value[index];
    const rectBefore = el?.getBoundingClientRect();
    const heightBefore = rectBefore?.height ?? 0;
    const rectTopBefore = rectBefore?.top ?? 0;
    const nextRatio = payload.width / payload.height;

    measuredRatios.value = { ...measuredRatios.value, [index]: nextRatio };

    if (el) {
      void nextTick(() => {
        const heightAfter = el.getBoundingClientRect().height;
        const delta = computeScrollAnchorDelta({
          pageIndex: index,
          activeIndex: currentIndex.value,
          rectTopBefore,
          heightBefore,
          heightAfter,
          isUserSliding: isUserSliding.value,
          isRestoring: isRestoring.value,
        });
        if (delta !== 0) {
          window.scrollBy(0, delta);
          lastScrollY = Math.max(0, window.scrollY);
        }
      });
    }
  }

  loader.markLoaded(index, payload);
};

const onSliderStart = () => {
  isUserSliding.value = true;
};

const onSliderEnd = () => {
  scrollDirection.value = 1;
  syncPreloadWindow([currentIndex.value]);
  void scrollToImage(currentIndex.value);
};

const scrollToImage = async (index: number) => {
  const targetElement = sheetRefs.value[index];
  if (targetElement) {
    await goTo(targetElement, {
      duration: 0,
      offset: 0,
    });
    lastScrollY = Math.max(0, window.scrollY);
    requestAnimationFrame(() => {
      isUserSliding.value = false;
      syncPreloadWindow([index]);
    });
  } else {
    isUserSliding.value = false;
  }
};

watch(currentIndex, (newIndex) => {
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
    if (!isUserSliding.value) {
      syncPreloadWindow();
    }
  },
);

onMounted(() => {
  lastScrollY = Math.max(0, window.scrollY);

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

  for (let index = 0; index < sheetRefs.value.length; index += 1) {
    const el = sheetRefs.value[index];
    if (el) observeElement(el, index);
  }

  window.addEventListener('scroll', scheduleSync, { passive: true });
  window.addEventListener('resize', scheduleSync, { passive: true });

  void nextTick(() => {
    const initialIndex = Math.min(
      Math.max(0, Math.floor(propsList.initialPageIndex)),
      Math.max(0, chapterLength.value - 1),
    );
    currentIndex.value = initialIndex;
    syncPreloadWindow([initialIndex]);
    if (initialIndex > 0) {
      void scrollToImage(initialIndex);
    }
    requestAnimationFrame(() => {
      isRestoring.value = false;
      lastScrollY = Math.max(0, window.scrollY);
    });
  });
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
  window.removeEventListener('scroll', scheduleSync);
  window.removeEventListener('resize', scheduleSync);
  if (syncFrame) {
    cancelAnimationFrame(syncFrame);
    syncFrame = 0;
  }
});
</script>

<template>
  <v-container ref="containerRef" :style="{ width: !isMobile ? '50%' : '100%' }" class="pa-0">
    <v-sheet color="transparent" @contextmenu.prevent="sheet = !sheet">
      <div
        v-for="(page, index) in sortedPages"
        :key="page.url"
        :ref="(el) => setItemRef(el, index)"
        class="manga-page-sheet"
      >
        <MangaPageImage
          :src="page.url || publicAssets.imageError"
          :alt="`第 ${index + 1} 页`"
          :status="loader.getPageState(index).status"
          :priority="loader.getPageState(index).priority"
          :should-decode="loader.getPageState(index).shouldDecode"
          :mounted="mountedIndices.has(index)"
          :aspect-ratio="getPageAspectRatio(index)"
          fit="width"
          @loaded="handlePageLoaded(index, $event)"
          @error="loader.markError(index)"
          @cancel="loader.cancelInFlight(index)"
          @retry="loader.retryPage(index)"
        />
      </div>
    </v-sheet>

    <slot name="chapterEnd" />

    <MangaReaderBottomSheet v-model="sheet" :chapters="propsList.chapters">
      <template #pageSlider>
        <v-slider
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
            <div class="ms-2 text-body-2">{{ currentIndex + 1 }}/{{ chapterLength }}</div>
          </template>
          <template #thumb-label>
            {{ currentIndex + 1 }}
          </template>
        </v-slider>
      </template>
    </MangaReaderBottomSheet>
  </v-container>
</template>

<style scoped>
.manga-page-sheet {
  width: 100%;
  background: #121212;
}
</style>

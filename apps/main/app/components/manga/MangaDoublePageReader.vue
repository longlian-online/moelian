<script setup lang="ts">
import { normalizeImageResourceKey } from '@moelian/contracts/common';
import type { PublicChapterMangaPage, PublicWorkChapterItem } from '@moelian/contracts/public';
import { buildDoublePagePreloadTargets } from '~/lib/manga/discrete-window';

interface SpreadPageEntry {
  pageIndex: number;
  page: PublicChapterMangaPage;
}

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
  pageBoundary: [edge: 'start' | 'end'];
}>();
defineSlots<{ chapterEnd?(props: { backToLastPage: () => void }): unknown }>();

const { readerMenu: sheet, readingMode, chapterEndVisible } = useMangaReaderContext();

const totalSpreads = computed(() => Math.ceil(props.pages.length / 2));

const getSpreadEntries = (spreadIndex: number): Array<SpreadPageEntry> => {
  const start = spreadIndex * 2;
  const entries: Array<SpreadPageEntry> = [];
  const first = props.pages[start];
  if (first) entries.push({ pageIndex: start, page: first });
  const second = props.pages[start + 1];
  if (second) entries.push({ pageIndex: start + 1, page: second });
  return readingMode.value ? entries.toReversed() : entries;
};

const {
  loader,
  windowIndex,
  totalSlides,
  hasEndSlide,
  showingChapterEnd,
  exitChapterEnd,
  sliderValue: displayIndex,
  mountedUnits: mountedSpreadIndices,
  mountedPageIndices,
  onSliderStart,
  onSliderUpdate,
  onSliderEnd,
} = useDiscreteMangaReader({
  pages: () => props.pages,
  totalUnits: totalSpreads,
  resolveInitialUnit: () => Math.floor(Math.max(0, props.initialPageIndex) / 2),
  resolveMountedPageIndices: (spreadIndices) => {
    const result = new Set<number>();
    for (const spreadIndex of spreadIndices) {
      for (const entry of getSpreadEntries(spreadIndex)) {
        result.add(entry.pageIndex);
      }
    }
    return result;
  },
  buildTargets: ({ currentUnit, direction, policy }) =>
    buildDoublePagePreloadTargets({
      currentSpreadIndex: currentUnit,
      totalPages: props.pages.length,
      direction,
      policy,
    }),
  onUnitChange: (spreadIndex) => emit('progressChange', spreadIndex * 2),
});

watch(
  showingChapterEnd,
  (visible) => {
    chapterEndVisible.value = visible;
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  chapterEndVisible.value = false;
});

const { tapZone, handleClick, handleMouseMove, touchOptions } = useMangaPageNavigation(
  windowIndex,
  totalSlides,
  readingMode,
  (edge) => emit('pageBoundary', edge),
);
</script>

<template>
  <VContainer
    height="100vh"
    class="pa-0 relative-container manga-reader-frame manga-reader-frame--double"
  >
    <VWindow
      v-model="windowIndex"
      class="h-100 manga-page-window"
      :reverse="readingMode"
      :class="{ 'cursor-prev': tapZone === 'left', 'cursor-next': tapZone === 'right' }"
      :touch="touchOptions"
      @contextmenu.prevent="sheet = !sheet"
      @click="handleClick"
      @mousemove="handleMouseMove"
    >
      <VWindowItem
        v-for="spreadNumber in totalSpreads"
        :key="`spread-${spreadNumber}`"
        class="h-100"
        :eager="mountedSpreadIndices.has(spreadNumber - 1)"
      >
        <div class="d-flex justify-center align-center h-100 w-100">
          <div
            v-for="entry in getSpreadEntries(spreadNumber - 1)"
            :key="normalizeImageResourceKey(entry.page.url) || `page-${entry.pageIndex}`"
            class="double-page-slot"
          >
            <MangaPageImage
              :src="entry.page.url"
              :alt="`第 ${entry.pageIndex + 1} 页`"
              :state="loader.getPageState(entry.pageIndex)"
              :image-element="loader.getImageElement(entry.pageIndex)"
              :mounted="mountedPageIndices.has(entry.pageIndex)"
              fit="contain"
              @retry="loader.retryPage(entry.pageIndex)"
            />
          </div>
        </div>
      </VWindowItem>
      <VWindowItem v-if="hasEndSlide" key="chapter-end" class="h-100">
        <div class="manga-end-slide">
          <slot name="chapterEnd" :back-to-last-page="exitChapterEnd" />
        </div>
      </VWindowItem>
    </VWindow>

    <MangaReaderBottomSheet v-model="sheet" :chapters="props.chapters">
      <template #pageSlider>
        <VSlider
          :model-value="displayIndex"
          hide-details
          :max="Math.max(1, totalSpreads)"
          :min="1"
          :step="1"
          thumb-label
          show-ticks
          @start="onSliderStart"
          @update:model-value="onSliderUpdate"
          @end="onSliderEnd"
        >
          <template #append>
            <div class="ms-2 text-body-medium">{{ displayIndex }}/{{ totalSpreads }}</div>
          </template>
        </VSlider>
      </template>
    </MangaReaderBottomSheet>
  </VContainer>
</template>

<style scoped>
.relative-container {
  background-color: rgb(var(--v-theme-background));
}

.double-page-slot {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 1 50%;
  max-width: 50%;
  height: 100%;
}

.cursor-prev {
  cursor: url('~/assets/images/left-arrow.png'), auto;
}

.cursor-next {
  cursor: url('~/assets/images/right-arrow.png'), auto;
}

.manga-end-slide {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  width: 100%;
  padding: calc(20px + env(safe-area-inset-top)) 24px calc(24px + env(safe-area-inset-bottom));
  overflow-y: auto;
  overscroll-behavior: contain;
}
</style>

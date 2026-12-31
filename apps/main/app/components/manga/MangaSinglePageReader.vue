<script setup lang="ts">
import { normalizeImageResourceKey } from '@moelian/contracts/common';
import type { PublicChapterMangaPage, PublicWorkChapterItem } from '@moelian/contracts/public';
import { buildSinglePagePreloadTargets } from '~/lib/manga/discrete-window';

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

const totalPages = computed(() => props.pages.length);

const {
  loader,
  windowIndex,
  totalSlides,
  hasEndSlide,
  showingChapterEnd,
  exitChapterEnd,
  sliderValue: displayIndex,
  mountedPageIndices: mountedIndices,
  onSliderStart,
  onSliderUpdate,
  onSliderEnd,
} = useDiscreteMangaReader({
  pages: () => props.pages,
  totalUnits: totalPages,
  resolveInitialUnit: () => props.initialPageIndex,
  buildTargets: ({ currentUnit, direction, policy }) =>
    buildSinglePagePreloadTargets({
      currentIndex: currentUnit,
      totalPages: totalPages.value,
      direction,
      policy,
    }),
  onUnitChange: (pageIndex) => emit('progressChange', pageIndex),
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
  <div class="center-container">
    <VContainer class="pa-0 h-100 single-page-container manga-reader-frame">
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
          v-for="(page, index) in props.pages"
          :key="normalizeImageResourceKey(page.url) || `page-${index}`"
          class="h-100"
          :eager="mountedIndices.has(index)"
        >
          <div class="d-flex justify-center align-center h-100 w-100">
            <MangaPageImage
              :src="page.url"
              :alt="`第 ${index + 1} 页`"
              :state="loader.getPageState(index)"
              :image-element="loader.getImageElement(index)"
              :mounted="mountedIndices.has(index)"
              fit="contain"
              @retry="loader.retryPage(index)"
            />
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
            :max="Math.max(1, totalPages)"
            :min="1"
            :step="1"
            thumb-label
            show-ticks
            @start="onSliderStart"
            @update:model-value="onSliderUpdate"
            @end="onSliderEnd"
          >
            <template #append>
              <div class="ms-2 text-body-medium">{{ displayIndex }}/{{ totalPages }}</div>
            </template>
          </VSlider>
        </template>
      </MangaReaderBottomSheet>
    </VContainer>
  </div>
</template>

<style scoped>
.center-container {
  display: flex;
  justify-content: center;
  align-items: center;
  height: 100vh;
  height: 100dvh;
}

.single-page-container {
  background-color: transparent !important;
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
  padding: calc(20px + env(safe-area-inset-top)) 16px calc(24px + env(safe-area-inset-bottom));
  overflow-y: auto;
  overscroll-behavior: contain;
}
</style>

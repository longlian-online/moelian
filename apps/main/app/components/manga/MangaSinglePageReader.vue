<script setup lang="ts">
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

const { isMobile } = useDevice();

const sheet = inject<Ref<boolean>>('mangaReaderMenu', ref(false));
const readingMode = inject('readingMode') as Ref<boolean>;

const totalPages = computed(() => props.pages.length);

const {
  loader,
  currentUnit: onboarding,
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

const { tapZone, handleClick, handleMouseMove, touchOptions } = useMangaPageNavigation(
  onboarding,
  totalPages,
  readingMode,
  (edge) => emit('pageBoundary', edge),
);
</script>

<template>
  <div class="center-container">
    <v-container
      :width="isMobile ? '100%' : '50%'"
      :fluid="isMobile"
      class="pa-0 h-100 single-page-container"
    >
      <v-window
        v-model="onboarding"
        class="h-100 manga-page-window"
        :reverse="readingMode"
        :class="{ 'cursor-prev': tapZone === 'left', 'cursor-next': tapZone === 'right' }"
        :touch="touchOptions"
        @contextmenu.prevent="sheet = !sheet"
        @click="handleClick"
        @mousemove="handleMouseMove"
      >
        <v-window-item
          v-for="(page, index) in props.pages"
          :key="page.url || `page-${index}`"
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
        </v-window-item>
      </v-window>

      <MangaReaderBottomSheet v-model="sheet" :chapters="props.chapters">
        <template #pageSlider>
          <v-slider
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
              <div class="ms-2 text-body-2">{{ displayIndex }}/{{ totalPages }}</div>
            </template>
          </v-slider>
        </template>
      </MangaReaderBottomSheet>
    </v-container>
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
  cursor: url('/left-arrow.png'), auto;
}

.cursor-next {
  cursor: url('/right-arrow.png'), auto;
}
</style>

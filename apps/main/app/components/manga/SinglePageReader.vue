<script setup lang="ts">
import type { PublicChapterMangaPage, PublicWorkChapterItem } from '@moelian/contracts/public';
import { buildSinglePagePreloadTargets } from '~/lib/manga/discrete-window';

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
  pageBoundary: [edge: 'start' | 'end'];
}>();

const { isMobile } = useDevice();

const sheet = inject<Ref<boolean>>('mangaReaderMenu', ref(false));
const onboarding = ref(0);
const displayIndex = ref(1);
const flipDirection = ref<1 | -1>(1);
const isUserSliding = ref(false);

const readingMode = inject('readingMode') as Ref<boolean>;

const sortedPages = computed<Array<PublicChapterMangaPage>>(() => {
  if (propsList.pages.length > 0) {
    return propsList.pages;
  }
  return resolveSortedMangaPages(
    undefined,
    propsList.sortedUrls.length > 0 ? propsList.sortedUrls : propsList.data,
  );
});

const totalPages = computed(() => sortedPages.value.length);

const loader = useMangaImageLoader(sortedPages);

const mountedIndices = computed<Set<number>>(() => {
  const result = new Set<number>();
  const total = totalPages.value;
  if (total <= 0) return result;
  const center = onboarding.value;
  for (let offset = -1; offset <= 1; offset += 1) {
    const candidate = center + offset;
    if (candidate >= 0 && candidate < total) {
      result.add(candidate);
    }
  }
  return result;
});

const syncPreloadWindow = () => {
  loader.setMountedIndices(mountedIndices.value);
  loader.setTargets(
    buildSinglePagePreloadTargets({
      currentIndex: onboarding.value,
      totalPages: totalPages.value,
      direction: flipDirection.value,
      policy: loader.policy.value,
    }),
  );
};

const onSliderStart = () => {
  isUserSliding.value = true;
};

const onSliderEnd = () => {
  isUserSliding.value = false;
  syncPreloadWindow();
};

onMounted(() => {
  const initialIndex = Math.min(
    Math.max(0, Math.floor(propsList.initialPageIndex)),
    Math.max(0, totalPages.value - 1),
  );
  onboarding.value = initialIndex;
  displayIndex.value = initialIndex + 1;
  syncPreloadWindow();
});

const { tapZone, handleClick, handleMouseMove, touchOptions } = useMangaPageNavigation(
  onboarding,
  totalPages,
  readingMode,
  (edge) => emit('pageBoundary', edge),
);

watch(onboarding, (newVal, oldVal) => {
  if (newVal !== oldVal) {
    flipDirection.value = newVal < oldVal ? -1 : 1;
  }
  displayIndex.value = newVal + 1;
  emit('progressChange', newVal);
  if (!isUserSliding.value) {
    syncPreloadWindow();
  }
});

watch(displayIndex, (newVal) => {
  onboarding.value = newVal - 1;
});

watch(
  () => [loader.policy.value, totalPages.value] as const,
  () => {
    if (!isUserSliding.value) {
      syncPreloadWindow();
    }
  },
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
          v-for="(page, index) in sortedPages"
          :key="page.url || `page-${index}`"
          class="h-100"
          :eager="mountedIndices.has(index)"
        >
          <div class="d-flex justify-center align-center h-100 w-100">
            <MangaPageImage
              :src="page.url || publicAssets.imageError"
              :alt="`第 ${index + 1} 页`"
              :status="loader.getPageState(index).status"
              :priority="loader.getPageState(index).priority"
              :should-decode="loader.getPageState(index).shouldDecode"
              :mounted="mountedIndices.has(index)"
              fit="contain"
              @loaded="loader.markLoaded(index, $event)"
              @error="loader.markError(index)"
              @cancel="loader.cancelInFlight(index)"
              @retry="loader.retryPage(index)"
            />
          </div>
        </v-window-item>
      </v-window>

      <MangaReaderBottomSheet v-model="sheet" :chapters="propsList.chapters">
        <template #pageSlider>
          <v-slider
            v-model="displayIndex"
            hide-details
            :max="totalPages"
            :min="1"
            :step="1"
            thumb-label
            show-ticks
            @start="onSliderStart"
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

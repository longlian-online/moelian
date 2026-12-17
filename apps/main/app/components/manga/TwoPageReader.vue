<script setup lang="ts">
import type { PublicChapterMangaPage, PublicWorkChapterItem } from '@moelian/contracts/public';
import { buildDoublePagePreloadTargets } from '~/lib/manga/discrete-window';

interface SpreadPageEntry {
  pageIndex: number;
  page: PublicChapterMangaPage;
}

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

const sheet = inject<Ref<boolean>>('mangaReaderMenu', ref(false));
const onboarding = ref(0);
const displayIndex = ref(1);
const flipDirection = ref<1 | -1>(1);
const isUserSliding = ref(false);
const pageLayout = inject('pageLayout') as Ref<boolean>;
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

const totalSpreads = computed(() => {
  const imageCount = sortedPages.value.length;
  return pageLayout.value ? Math.ceil(imageCount / 2) : imageCount;
});

const getSpreadEntries = (spreadIndex: number): Array<SpreadPageEntry> => {
  const pages = sortedPages.value;
  if (!pageLayout.value) {
    const page = pages[spreadIndex];
    return page ? [{ pageIndex: spreadIndex, page }] : [];
  }
  const start = spreadIndex * 2;
  const entries: Array<SpreadPageEntry> = [];
  const first = pages[start];
  if (first) entries.push({ pageIndex: start, page: first });
  const second = pages[start + 1];
  if (second) entries.push({ pageIndex: start + 1, page: second });
  return readingMode.value ? entries.toReversed() : entries;
};

const loader = useMangaImageLoader(sortedPages);

const mountedSpreadIndices = computed<Set<number>>(() => {
  const result = new Set<number>();
  const total = totalSpreads.value;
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

const mountedPageIndices = computed<Set<number>>(() => {
  const result = new Set<number>();
  for (const spreadIndex of mountedSpreadIndices.value) {
    for (const entry of getSpreadEntries(spreadIndex)) {
      result.add(entry.pageIndex);
    }
  }
  return result;
});

const syncPreloadWindow = () => {
  loader.setMountedIndices(mountedPageIndices.value);
  loader.setTargets(
    buildDoublePagePreloadTargets({
      currentSpreadIndex: onboarding.value,
      totalPages: sortedPages.value.length,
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
  const initialSpread = Math.min(
    Math.floor(Math.max(0, propsList.initialPageIndex) / 2),
    Math.max(0, totalSpreads.value - 1),
  );
  onboarding.value = initialSpread;
  displayIndex.value = initialSpread + 1;
  syncPreloadWindow();
});

const { tapZone, handleClick, handleMouseMove, touchOptions } = useMangaPageNavigation(
  onboarding,
  totalSpreads,
  readingMode,
  (edge) => emit('pageBoundary', edge),
);

watch(onboarding, (newVal, oldVal) => {
  if (newVal !== oldVal) {
    flipDirection.value = newVal < oldVal ? -1 : 1;
  }
  displayIndex.value = newVal + 1;
  emit('progressChange', newVal * 2);
  if (!isUserSliding.value) {
    syncPreloadWindow();
  }
});

watch(displayIndex, (newVal) => {
  onboarding.value = newVal - 1;
});

watch(
  () => [loader.policy.value, totalSpreads.value] as const,
  () => {
    if (!isUserSliding.value) {
      syncPreloadWindow();
    }
  },
);
</script>

<template>
  <v-container width="80%" height="100vh" class="pa-0 relative-container">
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
        v-for="spreadNumber in totalSpreads"
        :key="`spread-${spreadNumber}`"
        class="h-100"
        :eager="mountedSpreadIndices.has(spreadNumber - 1)"
      >
        <div class="d-flex justify-center align-center h-100 w-100">
          <div
            v-for="entry in getSpreadEntries(spreadNumber - 1)"
            :key="entry.page.url || `page-${entry.pageIndex}`"
            class="double-page-slot"
          >
            <MangaPageImage
              :src="entry.page.url || publicAssets.imageError"
              :alt="`第 ${entry.pageIndex + 1} 页`"
              :status="loader.getPageState(entry.pageIndex).status"
              :priority="loader.getPageState(entry.pageIndex).priority"
              :should-decode="loader.getPageState(entry.pageIndex).shouldDecode"
              :mounted="mountedPageIndices.has(entry.pageIndex)"
              fit="contain"
              @loaded="loader.markLoaded(entry.pageIndex, $event)"
              @error="loader.markError(entry.pageIndex)"
              @cancel="loader.cancelInFlight(entry.pageIndex)"
              @retry="loader.retryPage(entry.pageIndex)"
            />
          </div>
        </div>
      </v-window-item>
    </v-window>

    <MangaReaderBottomSheet v-model="sheet" :chapters="propsList.chapters">
      <template #pageSlider>
        <v-slider
          v-model="displayIndex"
          hide-details
          :max="totalSpreads"
          :min="1"
          :step="1"
          thumb-label
          show-ticks
          @start="onSliderStart"
          @end="onSliderEnd"
        >
          <template #append>
            <div class="ms-2 text-body-2">{{ displayIndex }}/{{ totalSpreads }}</div>
          </template>
        </v-slider>
      </template>
    </MangaReaderBottomSheet>
  </v-container>
</template>

<style scoped>
.relative-container {
  background-color: #121212 !important;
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
  cursor: url('/left-arrow.png'), auto;
}

.cursor-next {
  cursor: url('/right-arrow.png'), auto;
}
</style>

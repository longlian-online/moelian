<script setup lang="ts">
import type { PublicWorkChapterItem } from '@moelian/contracts/public';

const propsList = withDefaults(
  defineProps<{
    data: Array<string>;
    chapters: Array<PublicWorkChapterItem>;
    sortedUrls?: Array<string>;
    initialPageIndex?: number;
  }>(),
  {
    sortedUrls: () => [],
    initialPageIndex: 0,
  },
);

const emit = defineEmits<{
  progressChange: [pageIndex: number];
}>();
defineSlots<{ chapterEnd?(): unknown }>();

const { isMobile } = useDevice();

const chapterLength = computed(() => propsList.data.length);

const sheet = inject<Ref<boolean>>('mangaReaderMenu', ref(false));
const loadedPages = ref<Record<string, boolean>>({});
const currentIndex = ref(0);
const sheetRefs = ref<Array<Element | undefined>>([]);
const goTo = useVGoTo();
const isUserSliding = ref(false);
const isRestoring = ref(true);
const sortedUrls = computed(() =>
  propsList.sortedUrls.length > 0
    ? propsList.sortedUrls
    : sortUrlArrayByFilenameNaturalOrder(propsList.data),
);

let observer: IntersectionObserver | null = null;

onMounted(() => {
  const options = {
    root: null,
    threshold: 0.5,
    rootMargin: '0px',
  };

  observer = new IntersectionObserver((entries) => {
    if (isUserSliding.value) return;

    let mostVisibleEntry: IntersectionObserverEntry | null = null;
    let maxRatio = 0;

    for (const entry of entries) {
      if (entry.intersectionRatio > maxRatio) {
        maxRatio = entry.intersectionRatio;
        mostVisibleEntry = entry;
      }
    }

    if (mostVisibleEntry) {
      const target = mostVisibleEntry.target;
      const index = sheetRefs.value.findIndex((el) => el === target);
      if (index !== -1) {
        currentIndex.value = index;
      }
    }
  }, options);

  sheetRefs.value.forEach((el) => {
    if (el) observer?.observe(el);
  });

  void nextTick(() => {
    const initialIndex = Math.min(
      Math.max(0, Math.floor(propsList.initialPageIndex)),
      Math.max(0, chapterLength.value - 1),
    );
    currentIndex.value = initialIndex;
    void scrollToImage(initialIndex);
    requestAnimationFrame(() => {
      isRestoring.value = false;
    });
  });
});

onBeforeUnmount(() => {
  observer?.disconnect();
});

const setItemRef = (el: Element | ComponentPublicInstance | null, index: number) => {
  if (!el) return;
  const domEl: unknown = el instanceof Element ? el : el.$el;
  if (!(domEl instanceof Element)) return;

  if (index >= sheetRefs.value.length) {
    sheetRefs.value.length = index + 1;
  }

  sheetRefs.value[index] = domEl;
};

const onSliderStart = () => {
  isUserSliding.value = true;
};

const onSliderEnd = () => {
  void scrollToImage(currentIndex.value);
};

const scrollToImage = async (index: number) => {
  const targetElement = sheetRefs.value[index];
  if (targetElement) {
    const htmlElement = targetElement as HTMLElement;
    await goTo(htmlElement, {
      duration: 0,
      offset: 0,
    });
    setTimeout(() => {
      isUserSliding.value = false;
    }, 100);
  } else {
    isUserSliding.value = false;
  }
};

watch(currentIndex, (newIndex) => {
  if (!isRestoring.value) emit('progressChange', newIndex);
  if (isUserSliding.value) {
    void scrollToImage(newIndex);
  }
});
</script>

<template>
  <v-container :style="{ width: !isMobile ? '50%' : '100%' }" class="pa-0">
    <v-sheet
      v-for="(imgUrl, index) in sortedUrls"
      :ref="(el) => setItemRef(el, index)"
      :key="imgUrl"
      width="100%"
      class="manga-page-sheet"
      @contextmenu.prevent="sheet = !sheet"
    >
      <v-img
        :src="imgUrl || publicAssets.imageError"
        width="100%"
        :height="loadedPages[imgUrl] ? undefined : '100dvh'"
        transition="fade-transition"
        @load="loadedPages[imgUrl] = true"
        @error="loadedPages[imgUrl] = true"
      >
        <template #placeholder><MangaPageSkeleton /></template>
        <template #error>
          <v-img :src="publicAssets.imageError" width="100%" aspect-ratio="16/9" cover>
            <div class="d-flex fill-height align-center justify-center bg-black-alpha-50">
              <div class="text-center text-white">
                <v-icon icon="mdi-image-off-outline" size="48" class="mb-2" />
                <div class="text-subtitle-1">图片加载失败</div>
              </div>
            </div>
          </v-img>
        </template>
      </v-img>
    </v-sheet>

    <slot name="chapterEnd" />

    <MangaReaderBottomSheet v-model="sheet" :chapters="propsList.chapters">
      <template #pageSlider>
        <v-slider
          v-model="currentIndex"
          hide-details
          :max="chapterLength! - 1"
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
  background-color: white !important;
}
</style>

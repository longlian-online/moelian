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
      <!--  eager属性加载当前一话所有内容防止翻页卡顿 -->
      <v-window-item v-for="i in totalPages" :key="`page-${i}`" class="h-100" eager>
        <div class="d-flex justify-center align-center h-100">
          <template v-for="(imgUrl, index) in getPageImages(i)" :key="`img-${i}-${index}`">
            <v-img
              v-if="imgUrl"
              max-height="100vh"
              max-width="50%"
              transition="fade-transition"
              contain
              class="h-100 w-100 pa-0"
              :src="imgUrl || publicAssets.imageError"
            >
              <template #placeholder><MangaPageSkeleton /></template>
              <template #error>
                <v-img :src="publicAssets.imageError" width="100%" cover>
                  <div class="d-flex fill-height align-center justify-center bg-black-alpha-50">
                    <div class="text-center text-white">
                      <v-icon icon="mdi-image-off-outline" size="48" class="mb-2"></v-icon>
                      <div class="text-subtitle-1">图片加载失败</div>
                    </div>
                  </div>
                </v-img>
              </template>
            </v-img>
          </template>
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
        >
          <template #append>
            <div class="ms-2 text-body-2">{{ displayIndex }}/{{ totalPages }}</div>
          </template>
        </v-slider>
      </template>
    </MangaReaderBottomSheet>
  </v-container>
</template>

<script setup lang="ts">
import type { WorkDetailChapterItem } from '~/shared/dto/web/work';
import { publicAssets } from '~/utils/assets';

/**
 * Props
 * @prop data - 当前章节的图片 URL 列表
 * @prop chapters - 章节列表
 * @prop sortedUrls - 按文件名自然排序后的图片 URL 列表（由父组件提供）
 */
const propsList = defineProps({
  data: {
    type: Array as () => string[],
    required: true,
  },
  chapters: {
    type: Array as () => WorkDetailChapterItem[],
    required: true,
  },
  sortedUrls: {
    type: Array as () => string[],
    default: () => [],
  },
  initialPageIndex: {
    type: Number,
    default: 0,
  },
});

const emit = defineEmits<{
  progressChange: [pageIndex: number];
  pageBoundary: [edge: 'start' | 'end'];
}>();
/** 此组件不对外暴露 slot */

const sheet = inject<Ref<boolean>>('mangaReaderMenu', ref(false));
const onboarding = ref(0);
const displayIndex = ref(1);
//tabs变量
const pageLayout = inject('pageLayout') as Ref<boolean>;
const readingMode = inject('readingMode') as Ref<boolean>;
/** 使用父组件传入的 sortedUrls，若无则回退到本地计算 */
const sortedUrls = computed(() =>
  (propsList.sortedUrls?.length ?? 0) > 0
    ? propsList.sortedUrls
    : sortUrlArrayByFilenameNaturalOrder(propsList.data),
);
// 计算总页数
const totalPages = computed(() => {
  // 确保 currentChapter 存在
  const imageCount = (sortedUrls.value as string[] | undefined)?.length ?? 0;
  if (pageLayout.value) {
    return Math.ceil(imageCount / 2);
  }
  return imageCount;
});
const getPageImages = (pageIndex: number) => {
  const images = (sortedUrls.value as string[] | undefined) || [];
  const startIndex = pageIndex - 1;
  if (!pageLayout.value) {
    return [images[startIndex]];
  }
  const doublePageStartIndex = startIndex * 2;
  const doublePageImages = [images[doublePageStartIndex], images[doublePageStartIndex + 1]].filter(
    Boolean,
  ); // 过滤掉 undefined 值
  return readingMode.value ? doublePageImages.reverse() : doublePageImages;
};

onMounted(() => {
  const initialSpread = Math.min(
    Math.floor(Math.max(0, propsList.initialPageIndex) / 2),
    Math.max(0, totalPages.value - 1),
  );
  onboarding.value = initialSpread;
  displayIndex.value = initialSpread + 1;
});

const { tapZone, handleClick, handleMouseMove, touchOptions } = useMangaPageNavigation(
  onboarding,
  totalPages,
  readingMode,
  (edge) => emit('pageBoundary', edge),
);

watch(onboarding, (newVal) => {
  displayIndex.value = newVal + 1;
  emit('progressChange', newVal * 2);
});
watch(displayIndex, (newVal) => {
  onboarding.value = newVal - 1;
});
</script>

<style scoped>
.relative-container {
  background-color: white !important;
}

/* 定义左右箭头的光标样式 */
.cursor-prev {
  cursor: url('/left-arrow.png'), auto;
}

.cursor-next {
  cursor: url('/right-arrow.png'), auto;
}
</style>

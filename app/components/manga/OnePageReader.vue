<script setup lang="ts">
import type { WorkDetailChapterItem } from '#shared/dto/web/work';

/**
 * Props
 * @prop data - 当前章节的图片 URL 列表
 * @prop chapters - 章节列表
 * @prop sortedUrls - 按文件名自然排序后的图片 URL 列表（由父组件提供）
 */
const propsList = withDefaults(
  defineProps<{
    data: Array<string>;
    chapters: Array<WorkDetailChapterItem>;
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
/** 使用父组件传入的 sortedUrls，若无则回退到本地计算 */
const sortedUrls = computed(() =>
  propsList.sortedUrls.length > 0
    ? propsList.sortedUrls
    : sortUrlArrayByFilenameNaturalOrder(propsList.data),
);

// 初始化交叉观察器
let observer: IntersectionObserver | null = null;

onMounted(() => {
  const options = {
    root: null, //null默认为浏览器视口
    threshold: 0.5,
    rootMargin: '0px',
  };

  //entries：这是一个数组，包含了所有被观察到发生交叉变化的元素。
  observer = new IntersectionObserver((entries) => {
    if (isUserSliding.value) return; // 用户拖动滑块时不更新索引

    let mostVisibleEntry: IntersectionObserverEntry | null = null; // 存储当前最可见的 IntersectionObserverEntry 对象
    let maxRatio = 0; // maxRatio: 存储当前最大的可见比例

    for (const entry of entries) {
      // entry.intersectionRatio: 元素的可见比例，从0到1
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

  // 开始观察所有图片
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

//离开页面时移除observer
onBeforeUnmount(() => {
  observer?.disconnect();
});

// 收集元素引用
const setItemRef = (el: Element | ComponentPublicInstance | null, index: number) => {
  if (!el) return;
  // 获取到真实的 HTML 元素
  const domEl: unknown = el instanceof Element ? el : el.$el;
  if (!(domEl instanceof Element)) return;

  // 确保数组长度足够
  if (index >= sheetRefs.value.length) {
    sheetRefs.value.length = index + 1;
  }

  sheetRefs.value[index] = domEl;
};

// 滑块事件处理
const onSliderStart = () => {
  isUserSliding.value = true;
};

const onSliderEnd = () => {
  // 滚动到指定图片
  void scrollToImage(currentIndex.value);
};

// 滚动到指定图片
const scrollToImage = async (index: number) => {
  const targetElement = sheetRefs.value[index];
  if (targetElement) {
    const htmlElement = targetElement as HTMLElement;
    await goTo(htmlElement, {
      duration: 0, // 滚动动画持续时间
      offset: 0, //
      // easing: 'easeInOutCubic', // 平滑过渡效果
    });
    // 滚动完成后重置标志位
    setTimeout(() => {
      isUserSliding.value = false;
    }, 100);
  } else {
    isUserSliding.value = false;
  }
};

//实时预览
watch(currentIndex, (newIndex) => {
  if (!isRestoring.value) emit('progressChange', newIndex);
  if (isUserSliding.value) {
    // 如果用户正在拖动滑块，直接滚动到新位置
    void scrollToImage(newIndex);
  }
});

// 双页模式锁定逻辑已移至父组件
</script>

<template>
  <v-container :style="{ width: !isMobile ? '50%' : '100%' }" class="pa-0">
    <!-- 图片区 -->
    <!-- 上下滚动 -->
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

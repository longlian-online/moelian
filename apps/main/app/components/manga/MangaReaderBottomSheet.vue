<script setup lang="ts">
import type { PublicWorkChapterItem } from '@moelian/contracts/public';

const props = defineProps<{
  modelValue: boolean;
  chapters: Array<PublicWorkChapterItem>;
}>();

const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();

defineSlots<{ pageSlider?(): unknown }>();

const { isMobile } = useDevice();
const readerWidth = inject<ComputedRef<string>>('mangaReaderWidth');
const topVisible = inject<Ref<boolean>>('mangaReaderTopVisible');
const currentChapterId = inject<ComputedRef<number>>('mangaReaderChapterId');
const pageLayout = inject('pageLayout') as Ref<boolean>;
const scrollDirection = inject('scrollDirection') as Ref<boolean>;

const isSelectActive = ref(false);
const chapterMenuRef = useTemplateRef<{ $el?: unknown }>('chapterMenuRef');
let chapterMenuFrame = 0;
let chapterMenuFollowupFrame = 0;
const cancelChapterMenuScroll = () => {
  cancelAnimationFrame(chapterMenuFrame);
  cancelAnimationFrame(chapterMenuFollowupFrame);
  chapterMenuFrame = 0;
  chapterMenuFollowupFrame = 0;
};
const scrollCurrentChapterIntoView = () => {
  if (!isSelectActive.value) return;
  const listEl = chapterMenuRef.value?.$el;
  if (!(listEl instanceof HTMLElement)) return;
  const activeEl = listEl.querySelector<HTMLElement>('[data-active-chapter="true"]');
  if (!activeEl) return;
  scrollActiveChapterIntoView(listEl, activeEl);
};
const syncActiveChapterScroll = async () => {
  cancelChapterMenuScroll();
  await nextTick();
  scrollCurrentChapterIntoView();
  // Vuetify 浮层会在入场帧里更新最终高度，补两帧保证定位贴合当前视口。
  chapterMenuFrame = requestAnimationFrame(() => {
    scrollCurrentChapterIntoView();
    chapterMenuFollowupFrame = requestAnimationFrame(scrollCurrentChapterIntoView);
  });
};
const boundaryMessage = inject<Ref<string>>('mangaReaderBoundaryMessage');
const toggleFullscreen = inject<() => void>('mangaReaderFullscreen');
const chapterIndex = computed(() =>
  props.chapters.findIndex((chapter) => chapter.id === currentChapterId?.value),
);
const previousChapter = computed(() => props.chapters[chapterIndex.value - 1]);
const nextChapter = computed(() =>
  chapterIndex.value >= 0 ? props.chapters[chapterIndex.value + 1] : undefined,
);
const chapterPath = (id: number) => `/manga/chapter/${id}`;

const sheetModel = computed({
  get: () => props.modelValue,
  set: (val) => emit('update:modelValue', val),
});

const isVerticalReader = computed(() => !pageLayout.value && !scrollDirection.value);
useMangaReaderControls(sheetModel, isVerticalReader, topVisible);

watch(
  () => props.modelValue,
  (newVal) => {
    if (!newVal) isSelectActive.value = false;
  },
  { immediate: true, flush: 'sync' },
);
watch([isSelectActive, () => currentChapterId?.value, () => props.chapters.length], ([open]) => {
  if (!open) {
    cancelChapterMenuScroll();
    return;
  }
  void syncActiveChapterScroll();
});
onBeforeUnmount(cancelChapterMenuScroll);
</script>

<template>
  <!-- 纵向阅读的页码滑块需要滚动文档定位图片，不能锁定文档滚动。 -->
  <v-overlay
    v-model="sheetModel"
    :z-index="1000"
    scroll-strategy="none"
    class="manga-reader-overlay"
    content-class="manga-reader-overlay-content"
  >
    <v-container
      class="manga-reader-bottom-sheet bg-surface"
      :fluid="isMobile"
      :width="readerWidth"
    >
      <p v-if="boundaryMessage" class="manga-page-boundary" role="status">{{ boundaryMessage }}</p>
      <div v-if="$slots.pageSlider" class="manga-page-controls">
        <slot name="pageSlider" />
      </div>
      <div class="manga-chapter-nav">
        <v-btn
          stacked
          prepend-icon="mdi-skip-previous-outline"
          variant="text"
          :disabled="!previousChapter"
          :to="previousChapter && chapterPath(previousChapter.id)"
          @click="
            previousChapter &&
            markReaderChapterExit('prev_chapter', { entryAction: 'prev_chapter' })
          "
        >
          上一章
        </v-btn>
        <v-btn
          stacked
          prepend-icon="mdi-home-outline"
          variant="text"
          to="/manga"
          @click="markReaderChapterExit('back_home')"
        >
          主页
        </v-btn>
        <v-menu
          v-model="isSelectActive"
          location="top center"
          origin="bottom center"
          width="min(420px, calc(100vw - 32px))"
        >
          <template #activator="{ props: menuProps }">
            <v-btn
              v-bind="menuProps"
              stacked
              prepend-icon="mdi-format-list-bulleted"
              variant="text"
            >
              章节
            </v-btn>
          </template>
          <v-list ref="chapterMenuRef" class="manga-chapter-menu py-0" aria-label="选择章节">
            <v-list-item
              v-for="chapter in chapters"
              :key="chapter.id"
              :active="chapter.id === currentChapterId"
              color="primary"
              :aria-current="chapter.id === currentChapterId ? 'page' : undefined"
              :data-active-chapter="chapter.id === currentChapterId ? 'true' : undefined"
              :title="chapter.title"
              :to="chapterPath(chapter.id)"
              @click="
                chapter.id !== currentChapterId &&
                markReaderChapterExit('catalog_jump', { entryAction: 'reader_catalog' })
              "
            />
          </v-list>
        </v-menu>
        <v-btn stacked prepend-icon="mdi-fullscreen" variant="text" @click="toggleFullscreen?.()">
          全屏
        </v-btn>
        <v-btn
          stacked
          prepend-icon="mdi-skip-next-outline"
          variant="text"
          :disabled="!nextChapter"
          :to="nextChapter && chapterPath(nextChapter.id)"
          @click="
            nextChapter && markReaderChapterExit('next_chapter', { entryAction: 'next_chapter' })
          "
        >
          下一章
        </v-btn>
      </div>
    </v-container>
  </v-overlay>
</template>

<style scoped>
.manga-reader-overlay {
  align-items: flex-end;
  justify-content: center;
}
.manga-reader-overlay :deep(.manga-reader-overlay-content) {
  width: 100%;
  display: flex;
  justify-content: center;
}
.manga-reader-bottom-sheet {
  padding: 8px 12px calc(8px + env(safe-area-inset-bottom));
}
.manga-page-boundary {
  padding: 6px 8px 2px;
  text-align: center;
  font-size: 14px;
}
.manga-page-controls {
  display: flex;
  align-items: center;
  min-height: 44px;
  padding-inline: 6px;
}
.manga-page-controls :deep(.v-slider) {
  min-width: 0;
  flex: 1;
  margin: 0;
}
.manga-chapter-menu {
  position: relative;
  min-height: min(280px, 45dvh);
  max-height: 60dvh;
  overflow-y: auto;
}
.manga-chapter-menu :deep(.v-list-item-title) {
  white-space: normal;
  overflow-wrap: anywhere;
}
.manga-chapter-nav {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 2px;
}
.manga-chapter-nav > .v-btn {
  min-width: 0;
  padding-inline: 0;
  font-size: 12px;
  letter-spacing: 0;
}
</style>

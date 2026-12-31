<script setup lang="ts">
import type { PublicWorkChapterItem } from '@moelian/contracts/public';

const props = defineProps<{
  chapters: Array<PublicWorkChapterItem>;
}>();

defineSlots<{ pageSlider?(): unknown }>();

const sheetModel = defineModel<boolean>({ required: true });

const {
  topVisible,
  suppressScrollNav,
  chapterId: currentChapterId,
  doublePageActive: pageLayout,
  scrollDirection,
  boundaryMessage,
  toggleFullscreen,
  navigateToChapter,
} = useMangaReaderContext();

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
const chapterIndex = computed(() =>
  props.chapters.findIndex((chapter) => chapter.id === currentChapterId.value),
);
const previousChapter = computed(() => props.chapters[chapterIndex.value - 1]);
const nextChapter = computed(() =>
  chapterIndex.value >= 0 ? props.chapters[chapterIndex.value + 1] : undefined,
);
const chapterPath = (id: number) => `/manga/chapter/${id}`;

const handleChapterSelect = (event: MouseEvent | KeyboardEvent, id: number | undefined) => {
  if (
    id === undefined ||
    (event instanceof MouseEvent && event.button !== 0) ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  if (navigateToChapter?.(id)) {
    event.preventDefault();
    isSelectActive.value = false;
    sheetModel.value = false;
  }
};

const isVerticalReader = computed(() => !pageLayout.value && !scrollDirection.value);
useMangaReaderControls(sheetModel, isVerticalReader, topVisible, suppressScrollNav);

watch(
  sheetModel,
  (newVal) => {
    if (!newVal) isSelectActive.value = false;
  },
  { immediate: true, flush: 'sync' },
);
watch([isSelectActive, () => currentChapterId.value, () => props.chapters.length], ([open]) => {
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
  <VOverlay
    v-model="sheetModel"
    :z-index="1000"
    scroll-strategy="none"
    class="manga-reader-overlay"
    content-class="manga-reader-overlay-content"
  >
    <VContainer
      class="manga-reader-bottom-sheet bg-surface manga-reader-frame"
      :class="{ 'manga-reader-frame--double': pageLayout }"
    >
      <p v-if="boundaryMessage" class="manga-page-boundary" role="status">{{ boundaryMessage }}</p>
      <div v-if="$slots.pageSlider" class="manga-page-controls">
        <slot name="pageSlider" />
      </div>
      <div class="manga-chapter-nav">
        <VBtn
          stacked
          prepend-icon="mdi:skip-previous-outline"
          variant="text"
          :disabled="!previousChapter"
          :to="previousChapter && chapterPath(previousChapter.id)"
          @click="handleChapterSelect($event, previousChapter?.id)"
        >
          上一章
        </VBtn>
        <VBtn stacked prepend-icon="mdi:home-outline" variant="text" to="/"> 首页 </VBtn>
        <VMenu
          v-model="isSelectActive"
          location="top center"
          origin="bottom center"
          width="min(420px, calc(100% - 32px))"
        >
          <template #activator="{ props: menuProps }">
            <VBtn v-bind="menuProps" stacked prepend-icon="mdi:format-list-bulleted" variant="text">
              章节
            </VBtn>
          </template>
          <VList ref="chapterMenuRef" class="manga-chapter-menu py-0" aria-label="选择章节">
            <VListItem
              v-for="chapter in chapters"
              :key="chapter.id"
              :active="chapter.id === currentChapterId"
              color="primary"
              :aria-current="chapter.id === currentChapterId ? 'page' : undefined"
              :data-active-chapter="chapter.id === currentChapterId ? 'true' : undefined"
              :title="chapter.title"
              :to="chapterPath(chapter.id)"
              @click="handleChapterSelect($event, chapter.id)"
            />
          </VList>
        </VMenu>
        <VBtn stacked prepend-icon="mdi:fullscreen" variant="text" @click="toggleFullscreen()">
          全屏
        </VBtn>
        <VBtn
          stacked
          prepend-icon="mdi:skip-next-outline"
          variant="text"
          :disabled="!nextChapter"
          :to="nextChapter && chapterPath(nextChapter.id)"
          @click="handleChapterSelect($event, nextChapter?.id)"
        >
          下一章
        </VBtn>
      </div>
    </VContainer>
  </VOverlay>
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
  overscroll-behavior: contain;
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

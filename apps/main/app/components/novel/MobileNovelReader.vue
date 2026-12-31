<script setup lang="ts">
import type { SerialStatus } from '@moelian/contracts/common';
import type { PublicWorkChapterItem } from '@moelian/contracts/public';
import type { NovelChapterSegment, NovelReadingBlock } from '~/types/novel-content';

const props = defineProps<{
  workTitle?: string;
  chapterTitle?: string;
  restoringProgress?: boolean;
  windowAdjusting?: boolean;
  workId?: number;
  workPath: string;
  serialStatus?: SerialStatus | null;
  currentChapter: PublicWorkChapterItem | { id: number; sortOrder: number; title: string };
  loading?: boolean;
  loadFailed?: boolean;
  loadedContent: Array<NovelReadingBlock>;
  segments?: Array<NovelChapterSegment>;
  chapters: Array<PublicWorkChapterItem>;
  selectedChapterId: number | null;
  isFirstChapter: boolean;
  isLastChapter: boolean;
  prevChapter: PublicWorkChapterItem | null;
  nextChapter: PublicWorkChapterItem | null;
  hasPrevChapter?: boolean;
  loadingPrevChapter?: boolean;
  prevChapterError?: boolean;
  prevChapterTitle?: string;
  prevChapterTo?: string;
  hasNextChapter?: boolean;
  loadingNextChapter?: boolean;
  nextChapterError?: boolean;
  nextChapterTitle?: string;
  nextChapterTo?: string;
  navigateToChapter: (chapter: PublicWorkChapterItem) => void;
}>();

const emit = defineEmits<{
  openThemeSetting: [];
  shareWork: [];
  retry: [];
  readingScroll: [];
  'update:selectedChapterId': [value: number | null];
  shareSelection: [quote: string];
  windowAdjustingChange: [adjusting: boolean];
  retryPrevChapter: [];
  retryNextChapter: [];
}>();

const { formattedTime } = useCurrentTime();
const readerElement = useTemplateRef<HTMLElement>('readerElement');
const scrollElement = useTemplateRef<HTMLElement>('scrollElement');
const bottomControlsVisible = ref(true);
const controlsVisible = useScrollReveal(false, {
  scrollElement,
  paused: () => props.loading || props.restoringProgress || props.windowAdjusting,
  onDirection: (show) => {
    bottomControlsVisible.value = show;
  },
});
const chapterNavigationProps = computed(() => ({
  chapters: props.chapters,
  selectedChapterId: props.selectedChapterId,
  isFirstChapter: props.isFirstChapter,
  isLastChapter: props.isLastChapter,
  prevChapter: props.prevChapter,
  nextChapter: props.nextChapter,
  navigateToChapter: props.navigateToChapter,
}));
let pointerStart: { x: number; y: number; time: number } | null = null;
const recordPointer = (event: PointerEvent) => {
  pointerStart = { x: event.clientX, y: event.clientY, time: performance.now() };
};
const handleReadingTap = (event: MouseEvent) => {
  if (
    !pointerStart ||
    performance.now() - pointerStart.time > 500 ||
    Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 10
  )
    return;
  if (!window.getSelection()?.isCollapsed) return;
  const target = event.target instanceof Element ? event.target : null;
  if (
    !target ||
    target.closest(
      'button, a, input, .v-select, .v-overlay, .novel-selection-share__menu, .reader-classification-prompt, .reader-chapter-end',
    )
  )
    return;
  const paragraph = target.closest('.my-content');
  if (paragraph) {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const onText = [...range.getClientRects()].some(
      (rect) =>
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom,
    );
    if (onText) return;
  }
  controlsVisible.value = !controlsVisible.value;
  bottomControlsVisible.value = controlsVisible.value;
};

const openControls = () => {
  controlsVisible.value = true;
  bottomControlsVisible.value = true;
};

onMounted(() => {
  readerElement.value?.addEventListener('pointerdown', recordPointer);
  readerElement.value?.addEventListener('click', handleReadingTap);
});

onBeforeUnmount(() => {
  readerElement.value?.removeEventListener('pointerdown', recordPointer);
  readerElement.value?.removeEventListener('click', handleReadingTap);
});
defineSlots<{ afterContent?(): unknown }>();
</script>

<template>
  <div ref="readerElement" class="mobile-reader">
    <div class="mobile-reader-header">
      <div v-if="!controlsVisible" class="mobile-reader-status">
        <span class="mobile-reader-status-title">{{ chapterTitle }}</span>
        <VIcon icon="mdi:battery" size="18" />
        <ClientOnly><span>{{ formattedTime }}</span></ClientOnly>
      </div>
      <Transition name="reader-top">
        <header v-if="controlsVisible" class="mobile-reader-top" @click.stop @pointerdown.stop>
          <div class="reader-back">
            <VBtn
              icon="mdi:chevron-left"
              variant="text"
              :to="workId ? `/novel/${workId}` : '/novel'"
              aria-label="返回作品详情"
            />
          </div>
          <div class="reader-work-title">{{ workTitle || '小说' }}</div>
          <div class="reader-tools">
            <VBtn
              icon="mdi:cog-outline"
              variant="text"
              aria-label="阅读设置"
              @click="emit('openThemeSetting')"
            />
            <VBtn
              icon="mdi:share-variant-outline"
              variant="text"
              aria-label="分享作品"
              @click="emit('shareWork')"
            />
          </div>
        </header>
      </Transition>
    </div>
    <div
      ref="scrollElement"
      class="mobile-reader-scroll"
      data-novel-scroll
      @scroll="emit('readingScroll')"
    >
      <VSheet class="mobile-reader-sheet pa-2">
        <div
          v-if="hasPrevChapter && (loadingPrevChapter || prevChapterError)"
          class="novel-boundary-status reader-chapter-end"
          @click.stop
          @pointerdown.stop
        >
          <div v-if="loadingPrevChapter" class="novel-boundary-loading" role="status">
            <VProgressCircular indeterminate size="20" width="2" color="primary" />
            <span>正在加载上一章{{ prevChapterTitle ? `：${prevChapterTitle}` : '…' }}</span>
          </div>
          <div v-else-if="prevChapterError" class="novel-boundary-error" role="alert">
            <span>上一章加载失败</span>
            <div class="novel-boundary-error-actions">
              <VBtn size="small" color="primary" variant="flat" @click="emit('retryPrevChapter')">
                重试加载
              </VBtn>
              <VBtn v-if="prevChapterTo" size="small" variant="text" :to="prevChapterTo">
                直接跳转上一章
              </VBtn>
            </div>
          </div>
        </div>
        <NovelReadingContent
          :loaded-content
          :segments
          :loading
          :load-failed
          :restoring-progress
          :scroll-container="scrollElement"
          mobile
          @retry="emit('retry')"
          @share="emit('shareSelection', $event)"
          @window-adjusting-change="emit('windowAdjustingChange', $event)"
        />
        <slot name="afterContent" />
        <div
          v-if="hasNextChapter && (loadingNextChapter || nextChapterError)"
          class="novel-boundary-status reader-chapter-end"
          @click.stop
          @pointerdown.stop
        >
          <div v-if="loadingNextChapter" class="novel-boundary-loading" role="status">
            <VProgressCircular indeterminate size="20" width="2" color="primary" />
            <span>正在加载下一章{{ nextChapterTitle ? `：${nextChapterTitle}` : '…' }}</span>
          </div>
          <div v-else-if="nextChapterError" class="novel-boundary-error" role="alert">
            <span>下一章加载失败</span>
            <div class="novel-boundary-error-actions">
              <VBtn size="small" color="primary" variant="flat" @click="emit('retryNextChapter')">
                重试加载
              </VBtn>
              <VBtn v-if="nextChapterTo" size="small" variant="text" :to="nextChapterTo">
                直接跳转下一章
              </VBtn>
            </div>
          </div>
        </div>
        <ReaderChapterEnd
          v-else-if="!hasNextChapter && !loading && !loadFailed && loadedContent.length > 0"
          content-type="novel"
          :current-chapter
          :next-chapter="null"
          :prev-chapter
          :serial-status
          :work-path
          show-open-menu
          menu-label="章节目录"
          class="mobile-novel-chapter-end"
          @open-menu="openControls"
        />
        <div class="mobile-reader-bottom-spacer" aria-hidden="true" />
      </VSheet>
    </div>
    <footer
      v-if="bottomControlsVisible"
      class="mobile-reader-bottom"
      data-novel-bottom-bar
      :class="{ 'mobile-reader-bottom--animated': controlsVisible }"
      @click.stop
      @pointerdown.stop
    >
      <MobileNovelChapterNav
        v-bind="chapterNavigationProps"
        @update:selected-chapter-id="emit('update:selectedChapterId', $event)"
      />
    </footer>
  </div>
</template>

<style scoped>
.mobile-reader {
  position: relative;
  height: 100dvh;
  width: 100%;
  max-width: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.mobile-reader-header {
  --reader-text-start: calc(8px + 2rem);
  --reader-button-size: 40px;
  position: relative;
  flex: 0 0 calc(24px + env(safe-area-inset-top));
}
.mobile-reader-status,
.mobile-reader-top {
  position: absolute;
  inset: 0;
}
.mobile-reader-status {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: env(safe-area-inset-top) 12px 0;
  /* 对齐正文容器的内边距和段首缩进。 */
  padding-inline-start: var(--reader-text-start);
  font-size: 12px;
}
.mobile-reader-status-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mobile-reader-scroll {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior-x: none;
  overscroll-behavior-y: contain;
  overflow-anchor: none;
  padding-bottom: env(safe-area-inset-bottom);
}
.mobile-reader-sheet {
  min-width: 0;
  max-width: 100%;
}
.mobile-novel-chapter-end {
  margin-top: 20px;
}
.novel-boundary-status {
  display: flex;
  justify-content: center;
  width: 100%;
  padding: 20px 12px;
  color: rgb(var(--v-theme-on-surface));
}
.novel-boundary-loading,
.novel-boundary-error {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 14px;
  opacity: 0.85;
}
.novel-boundary-error {
  flex-direction: column;
}
.novel-boundary-error-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mobile-reader-bottom-spacer {
  /* 预留底部浮动导航高度，避免短章遮挡或显隐切换改变滚动范围。 */
  height: 112px;
}
.mobile-reader-top,
.mobile-reader-bottom {
  flex-shrink: 0;
  z-index: 40;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 0 20px rgba(0, 0, 0, 0.12);
}
.mobile-reader-top {
  inset-block-end: auto;
  min-height: calc(56px + env(safe-area-inset-top));
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr) 88px;
  align-items: center;
  padding: calc(8px + env(safe-area-inset-top)) 8px 8px;
}
.reader-work-title {
  text-align: center;
  font-size: 14px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.reader-tools {
  display: flex;
  justify-content: flex-end;
}
.reader-back {
  margin-inline-start: calc(var(--reader-text-start) - var(--reader-button-size) / 2 - 8px);
}
.reader-tools .v-btn,
.reader-back .v-btn {
  width: var(--reader-button-size);
  height: var(--reader-button-size);
}
.mobile-reader-bottom {
  position: absolute;
  inset: auto 0 0;
  padding-bottom: env(safe-area-inset-bottom);
}
@media (prefers-reduced-motion: no-preference) {
  .mobile-reader-bottom--animated {
    animation: reader-bottom-enter 0.2s ease-out;
  }
}
@keyframes reader-bottom-enter {
  from {
    transform: translateY(100%);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}
.reader-top-enter-active,
.reader-top-leave-active {
  transition:
    transform 0.2s ease,
    opacity 0.2s ease;
}
.reader-top-enter-from,
.reader-top-leave-to {
  transform: translateY(-100%);
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .reader-top-enter-active,
  .reader-top-leave-active {
    transition: none;
  }
}
</style>

<script setup lang="ts">
import type { PublicWorkChapterItem } from '@moelian/contracts/public';
import type { NovelReadingBlock } from '~/types/novel-content';

const props = defineProps<{
  loading?: boolean;
  loadFailed?: boolean;
  restoringProgress?: boolean;
  loadedContent: Array<NovelReadingBlock>;
  chapters: Array<PublicWorkChapterItem>;
  selectedChapterId: number | null;
  isFirstChapter: boolean;
  isLastChapter: boolean;
  prevChapter: PublicWorkChapterItem | null;
  nextChapter: PublicWorkChapterItem | null;
  currentChapter: PublicWorkChapterItem | { id: number; sortOrder: number; title: string };
  breadcrumbItems: Array<{ title: string; disabled: boolean; to: string }>;
  navigateToChapter: (chapter: PublicWorkChapterItem) => void;
}>();

const emit = defineEmits<{
  retry: [];
  'update:selectedChapterId': [value: number | null];
  openThemeSetting: [];
  shareSelection: [quote: string];
}>();

const headerVisible = useScrollReveal(true, {
  showAtTop: 63,
  animationFrame: true,
});
const CATALOG_ITEM_HEIGHT = 52;
const CATALOG_VIEWPORT_HEIGHT = 420;
const catalogVisible = ref(false);
const catalogScrollRef = useTemplateRef<{
  $el?: unknown;
  scrollToIndex?: (index: number) => void;
}>('catalogScrollRef');
let catalogScrollFrame = 0;
const cancelCatalogScroll = () => {
  cancelAnimationFrame(catalogScrollFrame);
  catalogScrollFrame = 0;
};
const syncCatalogScroll = async () => {
  cancelCatalogScroll();
  const activeIndex = props.chapters.findIndex((chapter) => chapter.id === props.currentChapter.id);
  if (activeIndex < 0) return;
  await nextTick();
  const scrollNow = () => {
    if (!catalogVisible.value) return;
    const scroller = catalogScrollRef.value;
    if (!scroller) return;
    const containerHeight =
      scroller.$el instanceof HTMLElement && scroller.$el.clientHeight > 0
        ? scroller.$el.clientHeight
        : CATALOG_VIEWPORT_HEIGHT;
    scroller.scrollToIndex?.(
      getCenteredVirtualScrollIndex(activeIndex, containerHeight, CATALOG_ITEM_HEIGHT),
    );
  };
  scrollNow();
  catalogScrollFrame = requestAnimationFrame(scrollNow);
};
watch([catalogVisible, () => props.currentChapter.id, () => props.chapters.length], ([open]) => {
  if (!open) {
    cancelCatalogScroll();
    return;
  }
  void syncCatalogScroll();
});
onBeforeUnmount(cancelCatalogScroll);
const selectCatalogChapter = (chapter: PublicWorkChapterItem) => {
  catalogVisible.value = false;
  props.navigateToChapter(chapter);
};

defineSlots<{ afterContent?(): unknown }>();
</script>

<template>
  <VContainer width="50%" class="desktop-novel-reader">
    <VSheet elevation="0" color="transparent" class="pa-0">
      <div class="bar">
        <div class="novel-bar-spacer" aria-hidden="true" />
        <div
          class="novel-bar d-flex justify-space-between align-center pa-2"
          :class="{ 'novel-bar--hidden': !headerVisible }"
          :inert="!headerVisible"
        >
          <ClientOnly>
            <VBreadcrumbs :items="breadcrumbItems" class="custom-breadcrumbs">
              <template #divider>
                <VIcon icon="mdi:chevron-right" />
              </template>
            </VBreadcrumbs>
          </ClientOnly>
          <VBtn elevation="0" prepend-icon="mdi:cog" @click="emit('openThemeSetting')"
            >阅读设置</VBtn
          >
        </div>

        <VSheet elevation="0" class="novel-content-sheet pa-6">
          <NovelReadingContent
            :loaded-content
            :loading
            :load-failed
            :restoring-progress
            @retry="emit('retry')"
            @share="emit('shareSelection', $event)"
          />
          <slot name="afterContent" />
          <div class="d-flex justify-space-between align-center">
            <VBtn
              elevation="0"
              prepend-icon="mdi:chevron-left"
              :disabled="isFirstChapter"
              variant="text"
              @click="prevChapter && navigateToChapter(prevChapter)"
            >
              上一章
            </VBtn>

            <VSelect
              :model-value="selectedChapterId"
              class="pa-2"
              label="选择章节"
              variant="underlined"
              :items="chapters"
              item-value="id"
              item-title="title"
              :list-props="{ class: 'novel-chapter-select-menu' }"
              @update:model-value="emit('update:selectedChapterId', $event)"
            >
              <template #selection="{ item }">
                <span class="selection-text-ellipsis">
                  {{ item.title ?? '' }}
                </span>
              </template>
              <template #item="{ props: itemProps, item }">
                <VListItem
                  v-bind="itemProps"
                  :to="`/novel/chapter/${item.id}`"
                  :title="`${item.title}`"
                />
              </template>
            </VSelect>

            <VBtn
              elevation="0"
              append-icon="mdi:chevron-right"
              variant="text"
              :disabled="isLastChapter"
              @click="nextChapter && navigateToChapter(nextChapter)"
            >
              {{ isLastChapter ? '没有更多了哦' : '下一章' }}
            </VBtn>
          </div>
          <div>
            <VBtn
              elevation="0"
              class="d-flex justify-center"
              prepend-icon="mdi:home"
              variant="text"
              to="/novel"
              >返回主页</VBtn
            >
          </div>
        </VSheet>
      </div>
    </VSheet>
  </VContainer>
  <nav class="novel-quick-actions" aria-label="小说阅读快捷操作">
    <VBtn
      class="novel-action-button"
      stacked
      variant="text"
      title="上一章"
      aria-label="上一章"
      :disabled="isFirstChapter"
      @click="prevChapter && navigateToChapter(prevChapter)"
      ><VIcon icon="mdi:chevron-left" /><span>上一章</span></VBtn
    >
    <VMenu
      v-model="catalogVisible"
      location="left center"
      max-width="80%"
      :close-on-content-click="false"
      :offset="12"
    >
      <template #activator="{ props: menuProps }">
        <VBtn
          v-bind="menuProps"
          class="novel-action-button"
          stacked
          variant="text"
          title="目录"
          aria-label="打开章节目录"
          ><VIcon icon="mdi:format-list-bulleted" /><span>目录</span></VBtn
        >
      </template>
      <VCard class="novel-catalog" width="360" max-width="100%">
        <div class="novel-catalog-heading">
          <span>章节目录 · {{ chapters.length }} 章</span
          ><VBtn
            icon="mdi:close"
            size="small"
            variant="text"
            aria-label="关闭目录"
            @click="catalogVisible = false"
          />
        </div>
        <VDivider />
        <VList aria-label="章节目录">
          <VVirtualScroll
            ref="catalogScrollRef"
            :items="chapters"
            :height="CATALOG_VIEWPORT_HEIGHT"
            :item-height="CATALOG_ITEM_HEIGHT"
          >
            <template #default="{ item }">
              <VListItem
                :title="item.title"
                :active="item.id === currentChapter.id"
                color="primary"
                :aria-current="item.id === currentChapter.id ? 'page' : undefined"
                @click="selectCatalogChapter(item)"
              />
            </template>
          </VVirtualScroll>
          <VListItem v-if="!chapters.length" title="暂无章节" />
        </VList>
      </VCard>
    </VMenu>
    <VBtn
      class="novel-action-button"
      stacked
      variant="text"
      title="下一章"
      aria-label="下一章"
      :disabled="isLastChapter"
      @click="nextChapter && navigateToChapter(nextChapter)"
      ><VIcon icon="mdi:chevron-right" /><span>下一章</span></VBtn
    >
    <VBtn class="novel-action-button" stacked variant="text" @click="emit('openThemeSetting')">
      <VIcon icon="mdi:cog-outline" /><span>设置</span>
    </VBtn>
    <VBtn
      class="novel-action-button"
      stacked
      variant="text"
      to="/novel"
      title="返回主页"
      aria-label="返回小说主页"
      ><VIcon icon="mdi:home-outline" /><span>回主页</span></VBtn
    >
  </nav>
</template>

<style scoped>
.custom-breadcrumbs :deep(.v-breadcrumbs-item) {
  max-width: 400px;
  min-width: 50px;
  display: inline-block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.custom-breadcrumbs :deep(.v-breadcrumbs-item--link):hover {
  color: #a6a897;
}

.selection-text-ellipsis {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: block;
  width: 100%;
}

.novel-bar-spacer {
  height: 64px;
}
.novel-bar {
  position: fixed;
  top: 0;
  left: 50%;
  width: calc(50% - 32px);
  min-width: 0;
  height: 64px;
  z-index: 20;
  transform: translateX(-50%);
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-top: 0;
  border-radius: 0 0 14px 14px;
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.06);
  transition:
    transform 0.22s ease,
    opacity 0.22s ease;
}
.novel-content-sheet {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-radius: 14px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.06);
}
.novel-bar--hidden {
  transform: translate(-50%, -105%);
  opacity: 0;
  pointer-events: none;
}
.novel-bar .custom-breadcrumbs {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  flex-wrap: nowrap;
}
.novel-bar :deep(.v-btn) {
  flex-shrink: 0;
}
.novel-quick-actions {
  position: fixed;
  top: 50%;
  right: max(24px, calc(25% - 76px));
  transform: translateY(-50%);
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 4px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.08);
  border-radius: 14px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.06);
}
.novel-catalog {
  background: rgb(var(--v-theme-surface));
}
.novel-catalog-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  font-size: 14px;
}
.novel-catalog :deep(.v-virtual-scroll) {
  max-height: 60vh;
  overscroll-behavior: contain;
}
:global(.novel-chapter-select-menu) {
  overscroll-behavior: contain;
}
@media (prefers-reduced-motion: reduce) {
  .novel-bar {
    transition: none;
  }
}

.novel-quick-actions .novel-action-button {
  min-width: 64px;
  height: 68px;
  padding: 8px;
  border-radius: 10px;
}
.novel-action-button :deep(.v-btn__content) {
  flex-direction: column;
  gap: 5px;
}
.novel-action-button span {
  font-size: 11px;
  line-height: 16px;
  letter-spacing: 0;
}
</style>

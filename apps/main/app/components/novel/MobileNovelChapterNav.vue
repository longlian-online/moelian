<script setup lang="ts">
import type { PublicWorkChapterItem } from '@moelian/contracts/public';

defineProps<{
  chapters: Array<PublicWorkChapterItem>;
  selectedChapterId: number | null;
  isFirstChapter: boolean;
  isLastChapter: boolean;
  prevChapter: PublicWorkChapterItem | null;
  nextChapter: PublicWorkChapterItem | null;
  navigateToChapter: (chapter: PublicWorkChapterItem, source?: 'prev' | 'next' | 'catalog') => void;
}>();
defineEmits<{ 'update:selectedChapterId': [value: number | null] }>();
</script>

<template>
  <div class="chapter-navigation">
    <div class="chapter-navigation-row">
      <v-btn
        variant="text"
        prepend-icon="mdi-chevron-left"
        :disabled="isFirstChapter"
        @click="prevChapter && navigateToChapter(prevChapter, 'prev')"
        >上一章</v-btn
      >
      <v-select
        :model-value="selectedChapterId"
        :items="chapters"
        item-title="title"
        item-value="id"
        label="选择章节"
        variant="underlined"
        density="compact"
        hide-details
        class="chapter-picker"
        :list-props="{ class: 'novel-chapter-menu py-0' }"
        :menu-props="{ width: 'calc(100vw - 32px)', maxWidth: 420 }"
        @update:model-value="$emit('update:selectedChapterId', $event)"
      />
      <v-btn
        variant="text"
        append-icon="mdi-chevron-right"
        :disabled="isLastChapter"
        @click="nextChapter && navigateToChapter(nextChapter, 'next')"
        >下一章</v-btn
      >
    </div>
    <v-btn
      variant="text"
      prepend-icon="mdi-home-outline"
      to="/novel"
      @click="markReaderChapterExit('back_home')"
      >返回主页</v-btn
    >
  </div>
</template>

<style scoped>
.chapter-navigation {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 12px 8px;
}
.chapter-navigation-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-width: 0;
  justify-content: center;
}
.chapter-navigation-row > .v-btn {
  flex-shrink: 0;
  min-width: 88px;
  padding-inline: 8px;
}
.chapter-picker {
  flex: 0 1 180px;
  width: 0;
  min-width: 0;
}
.chapter-picker :deep(.v-select__selection-text) {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
:global(.novel-chapter-menu .v-list-item-title) {
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.4;
}
</style>

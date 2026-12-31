<script setup lang="ts">
import type { SerialStatus } from '@moelian/contracts/common';
import type { ChapterEndChapterRef } from '~/utils/chapterEnd';

const props = withDefaults(
  defineProps<{
    contentType: 'manga' | 'novel';
    currentChapter?: ChapterEndChapterRef | null;
    nextChapter?: ChapterEndChapterRef | null;
    prevChapter?: ChapterEndChapterRef | null;
    serialStatus?: SerialStatus | null;
    workPath: string;
    showBackToLastPage?: boolean;
    showOpenMenu?: boolean;
    menuLabel?: string;
  }>(),
  {
    currentChapter: null,
    nextChapter: null,
    prevChapter: null,
    serialStatus: null,
    menuLabel: '章节目录',
  },
);

const emit = defineEmits<{
  backToLastPage: [];
  openMenu: [];
}>();

defineOptions({ name: 'ReaderChapterEnd' });

const state = computed(() =>
  resolveChapterEndState({
    contentType: props.contentType,
    currentChapter: props.currentChapter,
    nextChapter: props.nextChapter,
    prevChapter: props.prevChapter,
    serialStatus: props.serialStatus,
    workPath: props.workPath,
  }),
);
</script>

<template>
  <section
    class="reader-chapter-end"
    :class="{ 'reader-chapter-end--complete': !state.hasNext }"
    aria-label="章节衔接导航"
    @click.stop
    @pointerdown.stop
  >
    <div class="rce-status">
      <VIcon
        :icon="state.hasNext ? 'mdi:book-open-page-variant-outline' : 'mdi:check-circle-outline'"
        size="18"
        aria-hidden="true"
      />
      <span>{{ state.statusLabel }}</span>
      <span v-if="state.currentTitle" class="rce-divider" aria-hidden="true">·</span>
      <span v-if="state.currentTitle" class="rce-current">{{ state.currentTitle }}</span>
    </div>

    <div class="rce-main">
      <p v-if="state.hasNext" class="rce-eyebrow">{{ state.subtitle }}</p>
      <h2 class="rce-heading">{{ state.heading }}</h2>
      <p v-if="!state.hasNext" class="rce-subtitle">{{ state.subtitle }}</p>
    </div>

    <div class="rce-primary">
      <VBtn
        color="primary"
        variant="flat"
        size="large"
        rounded="pill"
        :to="state.primaryAction.to"
        :append-icon="state.hasNext ? 'mdi:chevron-right' : undefined"
        :prepend-icon="state.hasNext ? undefined : 'mdi:arrow-left'"
        class="rce-primary-btn"
      >
        {{ state.primaryAction.label }}
      </VBtn>
    </div>

    <nav class="rce-secondary" aria-label="更多阅读操作">
      <VBtn
        v-if="showBackToLastPage"
        variant="text"
        size="small"
        prepend-icon="mdi:chevron-left"
        @click="emit('backToLastPage')"
      >
        回到末页
      </VBtn>
      <VBtn
        v-if="state.prevAction"
        variant="text"
        size="small"
        prepend-icon="mdi:skip-previous-outline"
        :to="state.prevAction.to"
      >
        {{ state.prevAction.label }}
      </VBtn>
      <VBtn
        v-if="showOpenMenu"
        variant="text"
        size="small"
        prepend-icon="mdi:format-list-bulleted"
        @click="emit('openMenu')"
      >
        {{ menuLabel }}
      </VBtn>
      <VBtn
        v-if="state.workAction"
        variant="text"
        size="small"
        prepend-icon="mdi:book-outline"
        :to="state.workAction.to"
      >
        {{ state.workAction.label }}
      </VBtn>
      <VBtn variant="text" size="small" prepend-icon="mdi:home-outline" :to="state.homeAction.to">
        {{ state.homeAction.label }}
      </VBtn>
    </nav>
  </section>
</template>

<style scoped>
.reader-chapter-end {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: 24px 20px 20px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
  border-radius: 14px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  text-align: center;
  cursor: auto;
}

.rce-status {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
  max-width: 100%;
  font-size: 13px;
  opacity: 0.78;
}

.rce-divider {
  opacity: 0.55;
}

.rce-current {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: min(320px, 100%);
}

.rce-main {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  max-width: 100%;
}

.rce-eyebrow {
  margin: 0;
  font-size: 12px;
  letter-spacing: 0.04em;
  opacity: 0.68;
}

.rce-heading {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.rce-subtitle {
  margin: 2px 0 0;
  font-size: 14px;
  line-height: 1.5;
  opacity: 0.78;
}

.rce-primary {
  display: flex;
  justify-content: center;
  width: 100%;
  margin-top: 2px;
}

.rce-primary-btn {
  min-width: min(240px, 100%);
  font-weight: 600;
  letter-spacing: 0.02em;
}

.rce-secondary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px 8px;
  width: 100%;
  padding-top: 6px;
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}

.rce-secondary :deep(.v-btn) {
  opacity: 0.84;
}

@media (max-width: 760px) {
  .reader-chapter-end {
    padding: 20px 16px 16px;
    border-radius: 12px;
  }

  .rce-heading {
    font-size: 16px;
  }
}
</style>

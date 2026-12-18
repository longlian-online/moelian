<script setup lang="ts">
import type { WorkTagBadge } from '@moelian/contracts/common';

type TagSize = 'small' | 'medium' | 'large';

interface Props {
  tags?: Array<WorkTagBadge>;
  size?: TagSize;
  maxVisible?: number;
}

const props = withDefaults(defineProps<Props>(), {
  tags: () => [],
  size: 'medium',
  maxVisible: 6,
});

const STICKER_PALETTE = ['#f08ea2', '#7cb3d1', '#e2a673', '#84bc96', '#ab94c9', '#e69a8d'] as const;

const STICKER_TILTS = ['-2deg', '1.4deg', '-1.2deg', '1.8deg', '-1deg', '1.5deg'] as const;

const settingStore = useSettingsStore();

const visibleTags = computed(() =>
  filterEndingTags(props.tags, settingStore.showEndingTags).slice(0, props.maxVisible),
);

const containerStyle = computed(() => {
  const gapMap: Record<TagSize, string> = {
    small: '6px 7px',
    medium: '8px 9px',
    large: '10px 11px',
  };
  return {
    gap: gapMap[props.size],
  };
});

const sizeClass = computed(() => `book-tag-${props.size}`);

const getStickerStyle = (index: number) => ({
  '--sticker-bg': STICKER_PALETTE[index % STICKER_PALETTE.length],
  '--sticker-rot': STICKER_TILTS[index % STICKER_TILTS.length],
});
</script>

<template>
  <div class="tags-wrapper">
    <div v-if="visibleTags.length > 0" class="book-tags-container" :style="containerStyle">
      <NuxtLink
        v-for="(tag, index) in visibleTags"
        :key="tag.id"
        :to="`/classify/${tag.id}`"
        class="book-tag"
        :class="sizeClass"
        :style="getStickerStyle(index)"
      >
        <span class="tag-spark" aria-hidden="true">✦</span>
        <span class="tag-text" :class="`tag-text-${size}`">{{ tag.name }}</span>
      </NuxtLink>
    </div>
  </div>
</template>

<style scoped>
.tags-wrapper {
  width: 100%;
  max-width: 100%;
}

.book-tags-container {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  max-width: 100%;
}

.book-tag {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  background: var(--sticker-bg, #f08ea2);
  border: 2.5px solid #ffffff;
  box-shadow:
    0 3px 9px rgba(105, 72, 55, 0.16),
    0 1px 2px rgba(105, 72, 55, 0.1);
  text-decoration: none;
  transform: rotate(var(--sticker-rot, 0deg));
  transition:
    transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1),
    box-shadow 0.2s ease;
  cursor: pointer;
}

.book-tag-small {
  gap: 3px;
  padding: 2px 8px;
  border-width: 2px;
}

.book-tag-medium {
  gap: 4px;
  padding: 3px 11px;
}

.book-tag-large {
  gap: 5px;
  padding: 4px 14px;
}

.book-tag:hover {
  transform: rotate(0deg) translateY(-3px) scale(1.06);
  box-shadow: 0 6px 14px rgba(105, 72, 55, 0.22);
}

.book-tag:active {
  transform: rotate(0deg) translateY(0) scale(0.97);
}

.book-tag:focus-visible {
  outline: 2px solid #ff758c;
  outline-offset: 2px;
}

.tag-spark {
  color: #ffffff;
  font-size: 10px;
  line-height: 1;
  opacity: 0.9;
  flex-shrink: 0;
}

.tag-text {
  color: #ffffff;
  font-weight: 700;
  line-height: 1.3;
  white-space: nowrap;
  letter-spacing: 0.04em;
  text-shadow: 0 1px 1px rgba(90, 52, 52, 0.14);
}

.tag-text-small {
  font-size: 11px;
}

.tag-text-medium {
  font-size: 12px;
}

.tag-text-large {
  font-size: 13px;
  letter-spacing: 0.05em;
}

@media (prefers-reduced-motion: reduce) {
  .book-tag {
    transition: none;
  }

  .book-tag:hover,
  .book-tag:active {
    transform: rotate(var(--sticker-rot, 0deg));
  }
}
</style>

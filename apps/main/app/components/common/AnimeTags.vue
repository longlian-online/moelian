<script setup lang="ts">
import type { WorkTagBadge } from '@moelian/contracts/common';

type TagSize = 'small' | 'medium' | 'large';
type TagPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

interface Props {
  tags?: ReadonlyArray<WorkTagBadge>;
  size?: TagSize;
  position?: TagPosition;
}

const props = withDefaults(defineProps<Props>(), {
  tags: () => [],
  size: 'medium',
  position: 'top-left',
});

const settingStore = useSettingsStore();

const visibleTags = computed(() => filterEndingTags(props.tags, settingStore.showEndingTags));

const positionClass = computed(() => `tags-position-${props.position}`);

const containerStyle = computed(() => {
  const gapMap = {
    small: '5px',
    medium: '6px',
    large: '8px',
  };
  return {
    gap: gapMap[props.size],
  };
});

const sizeClass = computed(() => `book-tag-${props.size}`);

const tagColorMap: Record<string, { from: string; to: string }> = {
  百合: { from: '#E8A0BF', to: '#BA68C8' },
  校园: { from: '#81C784', to: '#66BB6A' },
  治愈: { from: '#90CAF9', to: '#64B5F6' },
  恋爱: { from: '#F48FB1', to: '#EC407A' },
  搞笑: { from: '#FFB74D', to: '#FFA726' },
  热血: { from: '#EF5350', to: '#E53935' },
  悬疑: { from: '#9575CD', to: '#7E57C2' },
  奇幻: { from: '#4DD0E1', to: '#26C6DA' },
  日常: { from: '#AED581', to: '#9CCC65' },
  运动: { from: '#FF8A65', to: '#FF7043' },
  励志: { from: '#FFD54F', to: '#FFCA28' },
  冒险: { from: '#4FC3F7', to: '#29B6F6' },
  科幻: { from: '#7986CB', to: '#5C6BC0' },
  魔法: { from: '#BA68C8', to: '#AB47BC' },
  推理: { from: '#78909C', to: '#607D8B' },
};

const getColorFromString = (str: string) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }

  const hue = Math.abs(hash % 360);
  const saturation = 45 + (Math.abs(hash) % 16);
  const lightness = 50 + (Math.abs(hash >> 8) % 11);

  return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
};

const getTagStyle = (tag: string) => {
  if (tagColorMap[tag]) {
    const { from, to } = tagColorMap[tag];
    return {
      background: `linear-gradient(135deg, ${from} 0%, ${to} 100%)`,
    };
  }

  const color1 = getColorFromString(tag);
  const color2 = getColorFromString(tag + tag);

  return {
    background: `linear-gradient(135deg, ${color1} 0%, ${color2} 100%)`,
  };
};
</script>

<template>
  <div class="tags-wrapper" :class="positionClass">
    <div class="book-tags-container" :style="containerStyle">
      <div
        v-for="tag in visibleTags"
        :key="tag.id"
        class="book-tag"
        :class="sizeClass"
        :style="getTagStyle(tag.name)"
      >
        <div class="breathing-light" :class="`breathing-light-${size}`" />
        <span class="tag-text" :class="`tag-text-${size}`">{{ tag.name }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tags-wrapper {
  position: absolute;
  z-index: 25;
  max-width: calc(100% - 16px);
}

.tags-position-top-left {
  top: 8px;
  left: 8px;
  right: auto;
  bottom: auto;
}

.tags-position-top-right {
  top: 8px;
  right: 8px;
  left: auto;
  bottom: auto;
}

.tags-position-bottom-left {
  bottom: 8px;
  left: 8px;
  right: auto;
  top: auto;
}

.tags-position-bottom-right {
  bottom: 8px;
  right: 8px;
  left: auto;
  top: auto;
}

.book-tags-container {
  display: flex;
  flex-wrap: wrap;
  max-width: 100%;
}

.tags-position-top-right .book-tags-container,
.tags-position-bottom-right .book-tags-container {
  flex-direction: row-reverse;
}

.book-tag {
  display: flex;
  align-items: center;
  border: 1px solid rgba(255, 255, 255, 0.7);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15);
  transition: all 0.3s ease;
  cursor: default;
}

.book-tag-small {
  gap: 5px;
  padding: 2px 8px 2px 6px;
  border-radius: 3px 8px 3px 8px;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
}

.book-tag-medium {
  gap: 6px;
  padding: 3px 10px 3px 8px;
  border-radius: 4px 10px 4px 10px;
}

.book-tag-large {
  gap: 8px;
  padding: 4px 14px 4px 10px;
  border-radius: 5px 12px 5px 12px;
}

.book-tag:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.25);
  filter: brightness(1.1);
}

.breathing-light {
  background-color: #fff;
  border-radius: 50%;
  position: relative;
  flex-shrink: 0;
  animation: breathing 2s ease-in-out infinite;
}

.breathing-light-small {
  width: 6px;
  height: 6px;
}

.breathing-light-medium {
  width: 7px;
  height: 7px;
}

.breathing-light-large {
  width: 9px;
  height: 9px;
}

@keyframes breathing {
  0%,
  100% {
    opacity: 1;
    box-shadow: 0 0 3px #fff;
  }
  50% {
    opacity: 0.4;
    box-shadow: 0 0 1px #fff;
  }
}

.tag-text {
  color: #fff;
  font-weight: bold;
  text-shadow: 0 1px 1px rgba(0, 0, 0, 0.2);
  white-space: nowrap;
  letter-spacing: 0.5px;
}

.tag-text-small {
  font-size: 10px;
  letter-spacing: 0.4px;
}

.tag-text-medium {
  font-size: 11px;
}

.tag-text-large {
  font-size: 13px;
  letter-spacing: 0.8px;
}
</style>

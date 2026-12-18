<script setup lang="ts">
import type { ImageLoadEntry } from '~/lib/reader/preload-scheduler';
import { useAttachedReaderImage } from '~/lib/reader/useAttachedReaderImage';

const props = withDefaults(
  defineProps<{
    src: string;
    alt?: string;
    state: Readonly<ImageLoadEntry>;
    imageElement?: HTMLImageElement;
    mounted: boolean;
    aspectRatio?: number;
    fit?: 'width' | 'contain';
  }>(),
  {
    alt: '',
    imageElement: undefined,
    aspectRatio: undefined,
    fit: 'width',
  },
);

const emit = defineEmits<{
  retry: [];
}>();

const slotRef = useTemplateRef<HTMLDivElement>('slotRef');

const wrapperStyle = computed(() => {
  if (props.fit !== 'width' || !props.aspectRatio || props.aspectRatio <= 0) {
    return undefined;
  }
  return { aspectRatio: String(props.aspectRatio) };
});

const { isReady, imgClassName } = useAttachedReaderImage({
  slotRef,
  mounted: () => props.mounted,
  state: () => props.state,
  imageElement: () => props.imageElement,
  alt: () => props.alt,
  getClassName: (shouldFadeIn) => {
    const classes = [
      'manga-page-img',
      props.fit === 'contain' ? 'manga-page-img--contain' : 'manga-page-img--width',
    ];
    if (shouldFadeIn) {
      classes.push('manga-page-img--fade-in');
    }
    return classes.join(' ');
  },
});
</script>

<template>
  <div
    class="manga-page-frame"
    :class="fit === 'contain' ? 'manga-page-frame--contain' : 'manga-page-frame--width'"
    :style="wrapperStyle"
  >
    <div
      ref="slotRef"
      class="manga-page-slot"
      :class="fit === 'contain' ? 'manga-page-slot--contain' : 'manga-page-slot--width'"
    >
      <img
        v-if="isReady && !imageElement && src.length > 0"
        :src
        :alt
        decoding="async"
        draggable="false"
        :class="imgClassName"
      />
    </div>

    <MangaPageSkeleton v-if="mounted && state.status !== 'ready' && state.status !== 'error'" />

    <div v-else-if="mounted && state.status === 'error'" class="manga-page-error" role="alert">
      <v-icon icon="mdi-image-off-outline" size="44" class="mb-2" />
      <div class="text-subtitle-2 mb-3">图片加载失败</div>
      <v-btn
        size="small"
        variant="tonal"
        color="white"
        prepend-icon="mdi-refresh"
        @click.stop="emit('retry')"
      >
        点击重试
      </v-btn>
    </div>
  </div>
</template>

<style scoped>
.manga-page-frame {
  position: relative;
  overflow: hidden;
  background: rgb(var(--v-theme-background));
}

.manga-page-frame--width {
  width: 100%;
}

.manga-page-frame--contain {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
}

.manga-page-slot {
  width: 100%;
  height: 100%;
}

.manga-page-slot--contain {
  display: flex;
  align-items: center;
  justify-content: center;
}

:deep(.manga-page-img) {
  display: block;
  user-select: none;
}

:deep(.manga-page-img--width) {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

:deep(.manga-page-img--contain) {
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  object-fit: contain;
}

:deep(.manga-page-img--fade-in) {
  animation: manga-page-fade-in 0.12s ease-out;
}

@keyframes manga-page-fade-in {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  :deep(.manga-page-img--fade-in) {
    animation: none;
  }
}

.manga-page-error {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  text-align: center;
}
</style>

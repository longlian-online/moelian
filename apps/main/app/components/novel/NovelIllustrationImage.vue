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
    aspectRatio: number;
  }>(),
  {
    alt: '',
    imageElement: undefined,
  },
);

const emit = defineEmits<{
  retry: [];
}>();

const slotRef = useTemplateRef<HTMLDivElement>('slotRef');

const frameStyle = computed(() => ({
  aspectRatio: String(props.aspectRatio > 0 ? props.aspectRatio : 0.7),
}));

const { isReady, imgClassName } = useAttachedReaderImage({
  slotRef,
  mounted: () => props.mounted,
  state: () => props.state,
  imageElement: () => props.imageElement,
  alt: () => props.alt,
  getClassName: (shouldFadeIn) =>
    shouldFadeIn
      ? 'novel-illustration-img novel-illustration-img--fade-in'
      : 'novel-illustration-img',
});
</script>

<template>
  <div class="novel-illustration-frame rounded-lg" :style="frameStyle">
    <div ref="slotRef" class="novel-illustration-slot">
      <img
        v-if="isReady && !imageElement && src.length > 0"
        :src
        :alt
        decoding="async"
        draggable="false"
        :class="imgClassName"
      />
    </div>

    <div v-if="mounted && state.status === 'error'" class="novel-illustration-error" role="alert">
      <VIcon icon="mdi:image-off-outline" size="36" class="mb-2" />
      <div class="text-body-medium mb-3">插画加载失败</div>
      <VBtn
        size="small"
        variant="tonal"
        color="primary"
        prepend-icon="mdi:refresh"
        @click.stop="emit('retry')"
      >
        点击重试
      </VBtn>
    </div>

    <div
      v-else-if="!isReady"
      class="novel-illustration-skeleton"
      role="status"
      aria-label="插画加载中"
    />
  </div>
</template>

<style scoped>
.novel-illustration-frame {
  position: relative;
  width: 100%;
  overflow: hidden;
  user-select: none;
  background: rgba(var(--v-theme-on-background), 0.05);
}

.novel-illustration-slot {
  width: 100%;
  height: 100%;
}

:deep(.novel-illustration-img) {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  user-select: none;
  -webkit-user-drag: none;
}

:deep(.novel-illustration-img--fade-in) {
  animation: novel-illustration-fade-in 0.12s ease-out;
}

.novel-illustration-skeleton {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    100deg,
    rgba(var(--v-theme-on-background), 0.05) 25%,
    rgba(var(--v-theme-on-background), 0.11) 45%,
    rgba(var(--v-theme-on-background), 0.05) 65%
  );
  background-size: 220% 100%;
  animation: novel-illustration-shimmer 1.8s ease-in-out infinite;
}

.novel-illustration-error {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-background));
  text-align: center;
}

@keyframes novel-illustration-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes novel-illustration-shimmer {
  from {
    background-position: 100% 0;
  }
  to {
    background-position: -100% 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  :deep(.novel-illustration-img--fade-in),
  .novel-illustration-skeleton {
    animation: none;
  }
}
</style>

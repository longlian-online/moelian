<script setup lang="ts">
import type { MangaPageLoadStatus, PreloadPriority } from '~/lib/manga/preload-scheduler';

const props = withDefaults(
  defineProps<{
    src: string;
    alt?: string;
    status: MangaPageLoadStatus;
    mounted: boolean;
    priority?: PreloadPriority;
    shouldDecode?: boolean;
    aspectRatio?: number;
    fit?: 'width' | 'contain';
  }>(),
  {
    alt: '',
    priority: 'auto',
    aspectRatio: undefined,
    fit: 'width',
  },
);

const emit = defineEmits<{
  loaded: [payload: { width: number; height: number; decoded: boolean }];
  error: [];
  cancel: [];
  retry: [];
}>();

const imgRef = useTemplateRef<HTMLImageElement>('imgRef');
const wasReadyOnMount = ref(props.status === 'ready');
let loadToken = 0;

const shouldRenderImg = computed(
  () =>
    props.mounted &&
    props.src.length > 0 &&
    (props.status === 'loading' || props.status === 'ready'),
);

const wrapperStyle = computed(() => {
  if (props.fit !== 'width' || !props.aspectRatio || props.aspectRatio <= 0) {
    return undefined;
  }
  return { aspectRatio: String(props.aspectRatio) };
});

const finalizeLoad = (img: HTMLImageElement) => {
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  if (width <= 0 || height <= 0) {
    emit('error');
    return;
  }
  if (props.status !== 'loading') {
    return;
  }

  const token = ++loadToken;
  if (props.shouldDecode && typeof img.decode === 'function') {
    const finishDecoded = async () => {
      await img.decode().catch(() => undefined);
      if (token !== loadToken || !props.mounted || props.status !== 'loading') return;
      emit('loaded', { width, height, decoded: true });
    };
    void finishDecoded();
    return;
  }
  emit('loaded', { width, height, decoded: false });
};

const handleImgLoad = (event: Event) => {
  const target = event.currentTarget;
  if (!(target instanceof HTMLImageElement)) return;
  finalizeLoad(target);
};

const handleImgError = () => {
  loadToken += 1;
  emit('error');
};

const checkAlreadyComplete = () => {
  if (!shouldRenderImg.value || props.status !== 'loading') return;
  void nextTick(() => {
    const img = imgRef.value;
    if (img?.complete) {
      if (img.naturalWidth > 0) {
        finalizeLoad(img);
      } else {
        handleImgError();
      }
    }
  });
};

watch(
  () => props.mounted,
  (mounted, previous) => {
    if (mounted && !previous) {
      wasReadyOnMount.value = props.status === 'ready';
      checkAlreadyComplete();
    } else if (!mounted && previous) {
      loadToken += 1;
      if (props.status === 'loading') {
        emit('cancel');
      }
    }
  },
);

watch(
  () => [props.status, props.src] as const,
  ([status]) => {
    if (status === 'loading') {
      wasReadyOnMount.value = false;
      checkAlreadyComplete();
    }
  },
);

onMounted(checkAlreadyComplete);

onBeforeUnmount(() => {
  loadToken += 1;
  if (props.status === 'loading') {
    emit('cancel');
  }
});
</script>

<template>
  <div
    class="manga-page-frame"
    :class="fit === 'contain' ? 'manga-page-frame--contain' : 'manga-page-frame--width'"
    :style="wrapperStyle"
  >
    <img
      v-if="shouldRenderImg"
      ref="imgRef"
      :src
      :alt
      decoding="async"
      :fetchpriority="priority"
      draggable="false"
      class="manga-page-img"
      :class="{
        'manga-page-img--width': fit === 'width',
        'manga-page-img--contain': fit === 'contain',
        'manga-page-img--ready': status === 'ready',
        'manga-page-img--instant': wasReadyOnMount,
      }"
      @load="handleImgLoad"
      @error="handleImgError"
    />

    <MangaPageSkeleton v-if="mounted && status !== 'ready' && status !== 'error'" />

    <div v-else-if="mounted && status === 'error'" class="manga-page-error" role="alert">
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
  background: #121212;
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

.manga-page-img {
  display: block;
  opacity: 0;
  transition: opacity 0.12s ease-out;
  user-select: none;
}

.manga-page-img--width {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.manga-page-img--contain {
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  object-fit: contain;
}

.manga-page-img--ready {
  opacity: 1;
}

.manga-page-img--instant {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .manga-page-img {
    transition: none;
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
  background: #1c1c1c;
  color: #e0e0e0;
  text-align: center;
}
</style>

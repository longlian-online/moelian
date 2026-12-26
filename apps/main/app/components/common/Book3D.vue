<script setup lang="ts">
import { NuxtLink } from '#components';
import defaultCover from '~/assets/images/default.webp';
import errorCover from '~/assets/images/error-default.webp';

interface Props {
  homepage?: boolean;
  coverUrl: string | null;
  loading?: boolean;
  eager?: boolean;
  title: string;
  author: string;
  height?: number;
  width?: number;
  spineWidth?: number;
  showTitle?: boolean;
  showSpineText?: boolean;
  to?: string;
  selectable?: boolean;
  selected?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  height: 400,
  width: 260,
  spineWidth: 50,
  to: undefined,
});

const emit = defineEmits<{
  click: [event?: Event];
  imageLoad: [width: number];
}>();

defineSlots<{ overlay?(): unknown }>();
const { tooltipListeners } = useGlobalTooltip();

const linkComponent = computed(() => (props.to ? NuxtLink : props.selectable ? 'button' : 'div'));
const coverImg = useTemplateRef<HTMLImageElement>('coverImg');

const resolvedCoverUrl = computed(() => {
  if (props.loading) return '';
  const trimmed = props.coverUrl?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : defaultCover;
});

const imagePending = ref(props.loading || Boolean(props.coverUrl?.trim()));
const coverFailed = ref(false);
const skipRevealFade = ref(false);
const skeletonMounted = ref(imagePending.value);
let loadRequestedAt = 0;

const prefersReducedMotion = () =>
  import.meta.client &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const syncLoadedCover = (img: HTMLImageElement | null, instant: boolean) => {
  imagePending.value = false;
  if (
    instant ||
    prefersReducedMotion() ||
    !img?.isConnected ||
    performance.now() - loadRequestedAt < 48
  ) {
    skipRevealFade.value = true;
    skeletonMounted.value = false;
  }
  if (img?.naturalWidth && img.naturalHeight) {
    const totalWidth = (img.naturalWidth / img.naturalHeight) * props.height;

    const newWidth = props.homepage
      ? props.height * 0.6655
      : Math.max(150, Math.min(320, totalWidth - props.spineWidth));

    calculatedWidth.value = newWidth;
    emit('imageLoad', newWidth);
  }
};

watch(resolvedCoverUrl, () => {
  const pending = props.loading || Boolean(props.coverUrl?.trim());
  imagePending.value = pending;
  coverFailed.value = false;
  skipRevealFade.value = false;
  skeletonMounted.value = pending;
  loadRequestedAt = import.meta.client ? performance.now() : 0;
});

const calculatedWidth = ref<number>(props.width);
const containerStyle = computed(() => ({
  '--spine-width': `${props.homepage ? props.height * 0.05 : props.spineWidth}px`,
  height: `${props.height}px`,
}));

const wrapperStyle = computed(() => ({
  width: `${props.homepage ? props.height * 0.665 : calculatedWidth.value}px`,
  ...(props.homepage ? { aspectRatio: '266 / 369' } : {}),
}));

const handleImageLoad = (event: Event) => {
  const img = event.target instanceof HTMLImageElement ? event.target : coverImg.value;
  syncLoadedCover(img, false);
};

const handleImageError = () => {
  coverFailed.value = true;
  imagePending.value = false;
  skipRevealFade.value = true;
  skeletonMounted.value = false;
};

const handleSkeletonTransitionEnd = (event: TransitionEvent) => {
  if (event.propertyName === 'opacity' && !imagePending.value) {
    skeletonMounted.value = false;
  }
};

onMounted(() => {
  loadRequestedAt = performance.now();
  const img = coverImg.value;
  if (!img?.complete) return;
  if (img.naturalWidth > 0) {
    syncLoadedCover(img, true);
  } else if (resolvedCoverUrl.value) {
    handleImageError();
  }
});

const handleClick = (event?: Event) => {
  event?.stopPropagation();
  if (!props.to) {
    emit('click', event);
  }
};
</script>

<template>
  <div class="book-3d-container" :class="{ 'book-3d-home': homepage }" :style="containerStyle">
    <div class="book-3d-wrapper" :style="wrapperStyle">
      <component
        :is="linkComponent"
        class="book-cover-link"
        :to
        :type="!to && selectable ? 'button' : undefined"
        :aria-label="to ? `查看${title}` : selectable ? `选择${title}` : undefined"
        :aria-pressed="!to && selectable ? Boolean(selected) : undefined"
        @click="handleClick($event)"
      >
        <div class="book-body">
          <div
            v-if="!homepage"
            class="book-spine"
            :style="{
              backgroundImage: resolvedCoverUrl ? `url(${resolvedCoverUrl})` : undefined,
            }"
          >
            <div v-if="showSpineText" class="book-spine-content">
              <div class="book-spine-title">
                {{ title }}
              </div>
              <div class="book-spine-author">
                <span class="author-name">{{ author }}</span>
              </div>
            </div>
          </div>
          <template v-if="homepage">
            <div class="book-stack-layer book-stack-back" aria-hidden="true" />
            <div class="book-stack-layer book-stack-middle" aria-hidden="true" />
          </template>
          <div
            class="book-cover-main"
            :class="{ 'book-cover-main--loading': imagePending && (props.loading || props.eager) }"
            :aria-busy="imagePending"
          >
            <div
              v-if="skeletonMounted"
              class="simple-skeleton book-image-loading"
              :class="{
                'book-image-loading--hidden': !imagePending,
                'book-image-loading--instant': skipRevealFade,
              }"
              :role="imagePending ? 'status' : undefined"
              :aria-label="imagePending ? `正在加载${title}封面` : undefined"
              :aria-hidden="!imagePending || undefined"
              @transitionend="handleSkeletonTransitionEnd"
            >
              <SiteThemeImage variant="logo" class="skeleton-cover-symbol" aria-hidden="true" />
              <span class="skeleton-cover-line skeleton-cover-line--title" aria-hidden="true" />
              <span class="skeleton-cover-line skeleton-cover-line--subtitle" aria-hidden="true" />
            </div>
            <div v-if="coverFailed" class="book-cover-error">
              <img :src="errorCover" :alt="title" class="book-cover-image" decoding="async" />
            </div>
            <img
              v-else-if="resolvedCoverUrl"
              ref="coverImg"
              :key="resolvedCoverUrl"
              :src="resolvedCoverUrl"
              :alt="title"
              class="book-cover-image"
              :loading="eager ? 'eager' : 'lazy'"
              decoding="async"
              @load="handleImageLoad"
              @error="handleImageError"
            />
            <slot name="overlay" />
            <div v-if="showTitle" class="book-title-overlay" @click.stop>
              <span v-bind="tooltipListeners('右键复制标题', { copy: title })">
                {{ title }}
              </span>
            </div>
          </div>
        </div>
      </component>
    </div>
  </div>
</template>

<style scoped>
.book-3d-container {
  perspective: 1200px;
  perspective-origin: center center;
  width: 100%;
  margin: 20px 0;
  display: flex;
  justify-content: center;
  align-items: center;
}

.book-3d-wrapper {
  height: 100%;
  transform-style: preserve-3d;
  position: relative;
}

.book-cover-link {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: inherit;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
}

.book-cover-link:focus-visible {
  outline: 2px solid #b36550;
  outline-offset: 4px;
  border-radius: 6px;
}

.book-body {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transform: rotateY(35deg);
  transition: transform 0.6s cubic-bezier(0.4, 0, 0.2, 1);
  will-change: transform;
  -webkit-font-smoothing: antialiased;
}

.book-spine {
  position: absolute;
  top: 0px;
  height: 100%;
  left: 0;
  width: var(--spine-width);
  z-index: 5;
  transform-origin: right center;
  transform: translateX(calc(-1 * var(--spine-width))) rotateY(-90deg);

  background-size: auto 100%;
  background-position: left center;
  background-repeat: no-repeat;
  box-shadow: inset -3px 0 10px rgba(0, 0, 0, 0.5);
  overflow: hidden;
  backface-visibility: hidden;
}

.book-spine::after {
  content: '';
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.15);
  z-index: 1;
}

.book-spine-content {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 30px 4px;
  box-sizing: border-box;
}

.book-spine-title {
  color: #ffffff;
  font-size: 19px;
  font-weight: 800;
  font-style: italic;
  writing-mode: vertical-rl;
  text-orientation: upright;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.9);
  max-height: calc(100% - 110px);
  letter-spacing: 2px;
}

.book-spine-author {
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  font-style: italic;
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: 15px;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
}

.author-name {
  writing-mode: vertical-rl;
  text-orientation: upright;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-height: 70px;
  margin-bottom: 6px;
  letter-spacing: 1px;
}

.book-image-loading {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  opacity: 1;
  transition: opacity 280ms ease;
}
.book-image-loading--hidden {
  opacity: 0;
}
.book-image-loading--instant {
  transition: none;
}
@media (prefers-reduced-motion: reduce) {
  .book-image-loading {
    transition: none;
  }
}
.simple-skeleton {
  width: 100%;
  height: 100%;
  background: #ddd2c3;
  overflow: hidden;
}
.book-cover-main--loading .book-image-loading::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(
    100deg,
    transparent 15%,
    rgba(255, 250, 240, 0.6) 48%,
    transparent 80%
  );
  transform: translateX(-100%);
  animation: cover-skeleton-shimmer 1.7s ease-in-out infinite;
}
.skeleton-cover-symbol {
  width: 72%;
  max-width: 190px;
  height: auto;
  object-fit: contain;
  margin-bottom: 14px;
}
.skeleton-cover-line {
  display: block;
  height: 9px;
  border-radius: 5px;
  background: #c7b8a4;
}
.skeleton-cover-line--title {
  width: 54%;
}
.skeleton-cover-line--subtitle {
  width: 32%;
  height: 6px;
}
@keyframes cover-skeleton-shimmer {
  to {
    transform: translateX(100%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .book-cover-main--loading .book-image-loading::after {
    animation: none;
  }
}

@keyframes skeleton-loading {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

.book-cover-main {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #222;
  box-shadow: 5px 5px 20px rgba(0, 0, 0, 0.3);
  /* 封面稍微向前推 0.1px，避免 3D 变换下书脊边缘穿插。 */
  transform: translateZ(0.1px);
}

.book-cover-main::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  width: 2px;
  height: 100%;
  background: linear-gradient(
    to bottom,
    rgba(255, 255, 255, 0.5) 20%,
    rgba(255, 255, 255, 0.65) 50%,
    rgba(200, 200, 200, 0.4) 80%
  );
  z-index: 20;
  pointer-events: none;
  box-shadow:
    1px 0 1px rgba(255, 255, 255, 0.4),
    -1px 0 2px rgba(0, 0, 0, 0.2);
}

/* 封面图左侧含书脊像素：拉宽并左移 --spine-width 裁剪掉书脊，容器已按比例算好宽度故用 fill */
.book-cover-image {
  position: relative;
  display: block;
  width: calc(100% + var(--spine-width));
  height: 100%;
  left: calc(-1 * var(--spine-width));
  object-fit: fill;
  object-position: left center;
}

.book-cover-error {
  position: relative;
  width: 100%;
  height: 100%;
}

.book-cover-error::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(to bottom, rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.4));
  pointer-events: none;
}

.book-cover-main::after {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  width: 15px;
  height: 100%;
  z-index: 10;
  background: linear-gradient(
    to right,
    rgba(0, 0, 0, 0.4) 0%,
    rgba(0, 0, 0, 0.1) 20%,
    transparent 100%
  );
  pointer-events: none;
}

.book-body::before {
  content: '';
  position: absolute;
  bottom: -15px;
  left: -5px;
  width: calc(100% + 10px);
  height: 30px;
  background: rgba(0, 0, 0, 0.4);
  filter: blur(12px);
  transform: rotateX(90deg) translateZ(-10px);
  z-index: -1;
}

.book-title-overlay {
  position: absolute;
  bottom: 0;
  inset-inline: 0;
  padding: 16px 12px;
  color: white;
  font-weight: 600;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.6));
  z-index: 15;
}

@media (max-width: 960px) {
  .book-3d-wrapper {
    width: 220px;
  }
  .book-3d-container {
    --spine-width: 35px;
  }
}
.book-3d-container.book-3d-home .book-3d-wrapper {
  max-width: calc(100% - 32px);
  height: auto !important;
  flex: 0 1 auto;
}
.book-3d-home .book-body {
  transform: none;
  transform-style: flat;
  will-change: auto;
  filter: drop-shadow(0 2px 12px rgba(0, 0, 0, 0.1));
}
.book-3d-home .book-cover-image {
  height: 100% !important;
}
.book-3d-container.book-3d-home .book-stack-layer,
.book-3d-container.book-3d-home .book-cover-main {
  position: absolute;
  width: 94% !important;
  height: 96.2% !important;
  border-radius: 6px;
  transform-origin: left center;
}
.book-3d-home .book-stack-back {
  bottom: 0;
  right: 0;
  background: #e3dfe1;
}
.book-3d-home .book-stack-middle {
  top: 2%;
  left: 3%;
  background: #eeedee;
  transition: transform 0.6s cubic-bezier(0.19, 1.74, 0.47, 0.62) 0.05s;
}
.book-3d-home .book-cover-main {
  top: 0;
  left: 0;
  background: white;
  box-shadow: none;
  transform: none;
  transition: transform 0.6s cubic-bezier(0.19, 1.74, 0.47, 0.62);
}
.book-3d-home .book-cover-image {
  width: 100%;
  height: 100%;
  left: 0;
  object-fit: cover;
  object-position: center;
}
.book-3d-home .book-cover-main::before,
.book-3d-home .book-cover-main::after,
.book-3d-home .book-body::before {
  display: none;
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .book-3d-home .book-cover-link:hover .book-cover-main {
    transform: perspective(3000px) rotateY(-30deg);
  }
  .book-3d-home .book-cover-link:hover .book-stack-middle {
    transform: perspective(3000px) rotateY(-20deg);
  }
}
</style>

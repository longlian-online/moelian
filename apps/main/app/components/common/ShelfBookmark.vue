<script setup lang="ts">
import { NuxtLink } from '#components';
import type { HighlightSegment } from '@moelian/contracts/common';

const props = defineProps<{
  title: string;
  author?: string | null;
  to?: string;
  artworkKey?: string;
  titleSegments?: Array<HighlightSegment>;
  authorSegments?: Array<HighlightSegment>;
}>();

const hasTitleHighlight = computed(() =>
  Boolean(props.titleSegments?.some((segment) => segment.highlighted)),
);
const hasAuthorHighlight = computed(() =>
  Boolean(props.authorSegments?.some((segment) => segment.highlighted)),
);

const isLink = computed(() => Boolean(props.to));
const artworkSeed = computed(() => props.artworkKey ?? props.to);
const isLoadingPlaceholder = computed(() => !artworkSeed.value);
const authorLabel = computed(() =>
  props.author && props.author.length > 0 ? props.author : '未知作者',
);
const clientArtworkSrc = ref<string | undefined>(undefined);
// 静止态以单层渲染完整书签，仅在桌面悬停摇摆时拆分顶部挂环与底部纸面以减少首屏节点数。
const clipSplitActive = ref(false);
const artworkVisible = ref(false);
const surface = useTemplateRef<HTMLElement>('surface');
let visibilityObserver: IntersectionObserver | undefined;

// 书签装饰插画仅客户端近视口挂载后随机抽取，避免 SSR 源码污染与屏外书签首屏抢带宽。
onMounted(() => {
  const element = surface.value;
  if (typeof IntersectionObserver !== 'function' || !element) {
    artworkVisible.value = true;
  } else {
    visibilityObserver = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        artworkVisible.value = true;
        visibilityObserver?.disconnect();
        visibilityObserver = undefined;
      },
      { rootMargin: '200px 0px' },
    );
    visibilityObserver.observe(element);
  }

  watch(
    [artworkVisible, artworkSeed],
    ([visible, seed]) => {
      clientArtworkSrc.value = visible && seed ? getRandomArtwork() : undefined;
    },
    { immediate: true },
  );
});

let motion: Animation | undefined;
let floatGeneration = 0;
let isActive = true;

const stopFloating = () => {
  floatGeneration++;
  motion?.cancel();
  motion = undefined;
};

const setFloating = async (floating: boolean) => {
  if (!floating) {
    floatGeneration++;
    if (!motion) return;
  } else {
    if (!isActive) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!window.matchMedia('(hover: hover)').matches || reduced) return;
    const token = ++floatGeneration;
    if (!clipSplitActive.value) {
      clipSplitActive.value = true;
      await nextTick();
      if (token !== floatGeneration) return;
    }
  }
  const paper = surface.value?.querySelector<HTMLElement>('.bookmark-layer--paper');
  if (!paper) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // 先保存当前姿态，移开或再次进入时从当前位置接续。
  const current = getComputedStyle(paper).transform;
  motion?.cancel();
  const nextMotion = paper.animate(
    floating
      ? [
          { transform: current },
          { transform: 'skewX(1.5deg) rotate(-2deg)', offset: 0.3 },
          { transform: 'skewX(-1deg) rotate(1.4deg)', offset: 0.7 },
          { transform: 'skewX(0deg) rotate(0deg)' },
        ]
      : [{ transform: current }, { transform: 'skewX(0deg) rotate(0deg)' }],
    {
      duration: reduced ? 0 : floating ? 3000 : 650,
      iterations: floating ? Infinity : 1,
      easing: 'ease-in-out',
      fill: 'forwards',
    },
  );
  motion = nextMotion;
  if (!floating) {
    nextMotion.onfinish = () => {
      if (motion === nextMotion) {
        motion.cancel();
        motion = undefined;
      }
    };
  }
};
onActivated(() => {
  isActive = true;
});
onDeactivated(() => {
  isActive = false;
  stopFloating();
});
onBeforeUnmount(() => {
  isActive = false;
  stopFloating();
  visibilityObserver?.disconnect();
});
</script>

<template>
  <component
    :is="isLink ? NuxtLink : 'span'"
    class="bookmark"
    :class="{ 'bookmark--loading': isLoadingPlaceholder }"
    :to="isLink ? props.to : undefined"
    :aria-busy="isLoadingPlaceholder"
    :aria-hidden="isLink ? undefined : 'true'"
    :title="`${props.title} · ${authorLabel}`"
    :aria-label="isLink ? `${props.title} · ${authorLabel}` : undefined"
    @pointerenter="void setFloating(true)"
    @pointerleave="void setFloating(false)"
  >
    <span ref="surface" class="bookmark-surface" aria-hidden="true">
      <span v-if="clipSplitActive" class="bookmark-layer bookmark-layer--clip">
        <span class="bookmark-body">
          <template v-if="isLoadingPlaceholder">
            <span class="bookmark-base-placeholder bookmark-shimmer" />
            <span class="bookmark-skeleton-hook" />
          </template>
          <span v-else class="bookmark-art">
            <span class="bookmark-image">
              <span class="bookmark-base-art" />
            </span>
          </span>
        </span>
      </span>

      <span
        class="bookmark-layer bookmark-layer--paper"
        :class="{ 'bookmark-layer--paper-split': clipSplitActive }"
      >
        <span class="bookmark-body">
          <template v-if="isLoadingPlaceholder">
            <span class="bookmark-base-placeholder bookmark-shimmer">
              <span class="bookmark-skeleton-title" />
              <span class="bookmark-skeleton-author" />
            </span>
            <span v-if="!clipSplitActive" class="bookmark-skeleton-hook" />
          </template>
          <template v-else>
            <span class="bookmark-art">
              <span class="bookmark-image">
                <span class="bookmark-base-art" />
                <span
                  v-if="clientArtworkSrc"
                  class="bookmark-character-art"
                  :style="{ backgroundImage: `url(${clientArtworkSrc})` }"
                />
              </span>
            </span>
            <span class="bookmark-title-area">
              <span
                class="bookmark-title"
                :class="{ 'bookmark-title--highlighted': hasTitleHighlight }"
                :data-title="props.title"
              >
                <HighlightText
                  v-if="hasTitleHighlight && props.titleSegments"
                  :segments="props.titleSegments"
                />
              </span>
            </span>
            <span
              class="bookmark-author"
              :class="{ 'bookmark-author--highlighted': hasAuthorHighlight }"
              :data-author="authorLabel"
            >
              <HighlightText
                v-if="hasAuthorHighlight && props.authorSegments"
                :segments="props.authorSegments"
              />
            </span>
          </template>
        </span>
      </span>
    </span>
  </component>
</template>

<style scoped>
.bookmark {
  display: block;
  position: relative;
  width: 76px;
  height: 390px;
  text-decoration: none;
  perspective: 700px;
}
.bookmark-surface {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.bookmark-layer {
  position: absolute;
  inset: 0;
  transform-origin: 50% 18%;
}
.bookmark-layer--clip {
  clip-path: inset(0 0 82% 0);
}
.bookmark-layer--paper-split {
  clip-path: inset(18% -50% -10% -50%);
}
.bookmark-body {
  position: absolute;
  inset: 0;
}
.bookmark:focus-visible {
  outline: 2px solid #a82355;
  outline-offset: 4px;
}
.bookmark-art {
  position: absolute;
  inset: 0;
  overflow: hidden;
}
.bookmark-image {
  position: absolute;
  top: 0;
  left: 50%;
  transform: translateX(-50%);
  aspect-ratio: 820 / 1918;
  height: 100%;
}
.bookmark-base-art {
  display: block;
  width: 100%;
  height: 100%;
  background: url('~/assets/bookmarks/base.webp') center / 100% 100% no-repeat;
}
.bookmark-character-art {
  position: absolute;
  left: 31.707317%;
  top: 76.642336%;
  width: 36.585366%;
  height: 15.641293%;
  background-position: center;
  background-repeat: no-repeat;
  background-size: contain;
  animation: bookmark-art-fade 220ms ease;
}
.bookmark-title-area {
  position: absolute;
  top: 26%;
  left: 38%;
  transform: translateX(-50%);
  width: 40%;
  height: 50%;
  display: flex;
  flex-direction: row;
  justify-content: center;
  align-items: center;
  gap: 2px;
  overflow: hidden;
}
.bookmark-title,
.bookmark-author {
  font-family: 'Kaiti SC', 'STKaiti', 'KaiTi', 'Yu Mincho', serif;
  font-weight: 700;
  writing-mode: vertical-rl;
  text-orientation: mixed;
}
.bookmark-title {
  max-height: 100%;
  font-size: 17px;
  line-height: 1;
  letter-spacing: 1px;
  color: #2b1a14;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 桌面书签视觉文字由 CSS attr() 呈现，保证 SSR HTML 每本书仅输出 1 份语义文本节点。 */
.bookmark-title::before {
  content: attr(data-title);
}
.bookmark-author {
  position: absolute;
  top: 54%;
  left: 73%;
  transform: translateX(-50%);
  max-height: 21%;
  font-size: 14px;
  line-height: 1;
  letter-spacing: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #4a3228;
}
.bookmark-author::before {
  content: attr(data-author);
}
.bookmark-title--highlighted::before,
.bookmark-author--highlighted::before {
  content: none;
}
.bookmark :deep(.moelian-search-mark) {
  --moelian-highlight-bg: rgb(223 148 98 / 28%);
  --moelian-highlight-color: #a63418;
  padding: 0;
  border-radius: 2px;
}
.bookmark-base-placeholder {
  position: absolute;
  top: 6%;
  bottom: 6%;
  left: 5%;
  right: 5%;
  border: 1px solid #ddc6b5;
  border-radius: 8px 8px 4px 4px;
  background: #f5e9dc;
  overflow: hidden;
}
.bookmark-skeleton-title,
.bookmark-skeleton-author {
  position: absolute;
  width: 5px;
  border-radius: 4px;
  background: #dacbbb;
}
.bookmark-skeleton-title {
  top: 26%;
  left: 34%;
  height: 38%;
}
.bookmark-skeleton-author {
  top: 54%;
  left: 70%;
  width: 3px;
  height: 17%;
}
.bookmark-skeleton-hook {
  position: absolute;
  top: 0;
  left: calc(50% - 4px);
  width: 8px;
  height: 10%;
  border: 2px solid #c9b79e;
  border-radius: 50%;
  transform: rotate(-10deg);
}
.bookmark-shimmer::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(105deg, transparent 25%, rgb(255 250 241 / 70%) 50%, transparent 75%);
  animation: bookmark-shimmer 1.5s ease-in-out infinite;
}
@keyframes bookmark-art-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@keyframes bookmark-shimmer {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(100%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .bookmark-shimmer::after,
  .bookmark-character-art {
    animation: none;
  }
}
</style>

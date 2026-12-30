<script setup lang="ts">
import type { PublicFeaturedItem } from '@moelian/contracts/public';
import {
  FEATURED_END_NOTICE,
  FEATURED_MOBILE_DOT_LIMIT,
  FEATURED_QUOTE_ICON_PATH,
  FEATURED_QUOTE_ICON_VIEW_BOX,
  resolveFeaturedCardTheme,
  resolveFeaturedCuratorInitial,
  resolveFeaturedPrimaryTag,
} from '~/lib/home/featured';

const props = defineProps<{
  items: ReadonlyArray<PublicFeaturedItem>;
}>();

const activeIndex = defineModel<number>('activeIndex', { required: true });

const SLIDE_GAP_PX = 14;
const PROGRAMMATIC_SCROLL_LOCK_MS = 450;

const { resolveCoverSrc, handleCoverError } = useWorkCoverFallback();
const failedAvatarKeys = ref<Set<string>>(new Set());
const viewportRef = useTemplateRef<HTMLElement>('viewportRef');
let programmaticScrollTimer: ReturnType<typeof setTimeout> | undefined;
let programmaticTargetIndex: number | null = null;

const prefersReducedMotion = () =>
  import.meta.client &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const clearProgrammaticScrollLock = () => {
  if (programmaticScrollTimer !== undefined) {
    clearTimeout(programmaticScrollTimer);
    programmaticScrollTimer = undefined;
  }
  programmaticTargetIndex = null;
};

const total = computed(() => props.items.length);
const showDots = computed(() => total.value > 1 && total.value <= FEATURED_MOBILE_DOT_LIMIT);
const showCounter = computed(() => total.value > FEATURED_MOBILE_DOT_LIMIT);

const resolveHeadline = (item: PublicFeaturedItem): string | null => {
  const trimmed = item.headline?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
};

const hasEditorialOverlay = (item: PublicFeaturedItem): boolean =>
  item.curator !== null || resolveHeadline(item) !== null;

const resolveSummaryLine = (item: PublicFeaturedItem): string => {
  const description = item.work.description.trim();
  if (description.length > 0) {
    return `“${description}”`;
  }
  return `作者：${item.work.author}`;
};

const resolveAvatarSrc = (item: PublicFeaturedItem): string | null => {
  const url = item.curator?.avatarUrl?.trim();
  if (!url || failedAvatarKeys.value.has(url)) return null;
  return url;
};

const handleAvatarError = (url: string | null | undefined) => {
  if (!url || failedAvatarKeys.value.has(url)) return;
  const next = new Set(failedAvatarKeys.value);
  next.add(url);
  failedAvatarKeys.value = next;
};

/** 优先读取首张卡片实际渲染高度，避免不同屏高下步长漂移。 */
const resolveSlideStepHeight = (viewport: HTMLElement): number => {
  const firstSlide = viewport.querySelector<HTMLElement>('.featured-mobile-slide');
  if (firstSlide && firstSlide.offsetHeight > 0) {
    return firstSlide.offsetHeight + SLIDE_GAP_PX;
  }
  return Math.max(1, viewport.clientHeight - 92 + SLIDE_GAP_PX);
};

const handleScroll = () => {
  const viewport = viewportRef.value;
  if (!viewport || total.value <= 1) return;
  const nextIndex = Math.round(viewport.scrollTop / resolveSlideStepHeight(viewport));
  const clamped = Math.max(0, Math.min(total.value - 1, nextIndex));
  if (programmaticTargetIndex !== null) {
    if (clamped === programmaticTargetIndex) {
      clearProgrammaticScrollLock();
    }
    return;
  }
  if (clamped !== activeIndex.value) {
    activeIndex.value = clamped;
  }
};

const scrollToSlide = (index: number) => {
  const viewport = viewportRef.value;
  activeIndex.value = index;
  if (!viewport) return;
  clearProgrammaticScrollLock();
  const reduced = prefersReducedMotion();
  if (!reduced) {
    programmaticTargetIndex = index;
    programmaticScrollTimer = setTimeout(() => {
      clearProgrammaticScrollLock();
    }, PROGRAMMATIC_SCROLL_LOCK_MS);
  }
  viewport.scrollTo({
    top: index * resolveSlideStepHeight(viewport),
    behavior: reduced ? 'auto' : 'smooth',
  });
};

watch(
  () => props.items.map((item) => item.work.id).join(','),
  () => {
    clearProgrammaticScrollLock();
    viewportRef.value?.scrollTo({ top: 0, behavior: 'instant' });
  },
);

onBeforeUnmount(() => {
  clearProgrammaticScrollLock();
});
</script>

<template>
  <div class="featured-mobile">
    <div ref="viewportRef" class="featured-mobile-viewport" @scroll.passive="handleScroll">
      <article
        v-for="(item, index) in items"
        :key="item.work.id"
        class="featured-mobile-slide"
        :class="{ 'is-active': index === activeIndex }"
        :style="{
          '--featured-panel-bg': resolveFeaturedCardTheme(index).panelBg,
          '--featured-panel-rgb': resolveFeaturedCardTheme(index).panelRgb,
        }"
      >
        <NuxtLink
          :to="resolveChapterReadPath(item.work, item.firstChapterId)"
          class="featured-mobile-card"
        >
          <img
            :src="resolveCoverSrc(item.work.id, item.work.coverUrl)"
            :alt="`${item.work.title} 封面`"
            class="featured-mobile-cover"
            :loading="index === 0 ? 'eager' : 'lazy'"
            decoding="async"
            draggable="false"
            @error="handleCoverError(item.work.id)"
          />

          <div v-if="hasEditorialOverlay(item)" class="featured-mobile-editorial-overlay">
            <div v-if="item.curator !== null" class="featured-mobile-curator">
              <span
                class="featured-mobile-curator__avatar"
                :style="{ backgroundColor: resolveFeaturedCardTheme(index).badgeBg }"
              >
                <img
                  v-if="resolveAvatarSrc(item)"
                  :src="resolveAvatarSrc(item) ?? undefined"
                  :alt="item.curator.nickname"
                  class="featured-mobile-curator__img"
                  loading="lazy"
                  decoding="async"
                  @error="handleAvatarError(item.curator.avatarUrl)"
                />
                <span v-else>{{ resolveFeaturedCuratorInitial(item.curator.nickname) }}</span>
              </span>
              <span class="featured-mobile-curator__name">{{ item.curator.nickname }}</span>
            </div>

            <div class="featured-mobile-quote">
              <div v-if="resolveHeadline(item)" class="featured-mobile-headline-row">
                <svg
                  class="featured-quote-mark featured-quote-mark--open"
                  :viewBox="FEATURED_QUOTE_ICON_VIEW_BOX"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path :d="FEATURED_QUOTE_ICON_PATH" />
                </svg>
                <p class="featured-mobile-headline">{{ resolveHeadline(item) }}</p>
              </div>

              <div class="featured-mobile-synopsis-wrap">
                <p v-if="item.work.description.trim()" class="featured-mobile-synopsis">
                  {{ item.work.description.trim() }}
                </p>
                <svg
                  v-if="resolveHeadline(item) || item.work.description.trim()"
                  class="featured-quote-mark featured-quote-mark--close"
                  :viewBox="FEATURED_QUOTE_ICON_VIEW_BOX"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path :d="FEATURED_QUOTE_ICON_PATH" />
                </svg>
              </div>
            </div>

            <div class="featured-mobile-footer">
              <span class="featured-mobile-title">《{{ item.work.title }}》</span>
              <span v-if="resolveFeaturedPrimaryTag(item)" class="featured-mobile-tag">
                {{ resolveFeaturedPrimaryTag(item) }}
              </span>
            </div>
          </div>

          <div v-else class="featured-mobile-fallback-overlay">
            <div class="featured-mobile-scrim" aria-hidden="true" />
            <div class="featured-mobile-work-bar">
              <div class="featured-mobile-thumb">
                <img
                  :src="resolveCoverSrc(item.work.id, item.work.coverUrl)"
                  :alt="`${item.work.title} 缩略封面`"
                  class="featured-mobile-thumb__img"
                  :loading="index === 0 ? 'eager' : 'lazy'"
                  decoding="async"
                  draggable="false"
                  @error="handleCoverError(item.work.id)"
                />
              </div>

              <div class="featured-mobile-work-meta">
                <div class="featured-mobile-work-header">
                  <span class="featured-mobile-title">《{{ item.work.title }}》</span>
                  <span v-if="resolveFeaturedPrimaryTag(item)" class="featured-mobile-tag">
                    {{ resolveFeaturedPrimaryTag(item) }}
                  </span>
                </div>
                <p class="featured-mobile-fallback-desc">
                  {{ resolveSummaryLine(item) }}
                </p>
              </div>
            </div>
          </div>
        </NuxtLink>
      </article>

      <p class="featured-mobile-end">{{ FEATURED_END_NOTICE }}</p>
    </div>

    <div v-if="showDots" class="featured-mobile-dots" role="tablist" aria-label="精选切换进度">
      <button
        v-for="(item, index) in items"
        :key="item.work.id"
        type="button"
        role="tab"
        class="featured-mobile-dot"
        :class="{ 'is-active': index === activeIndex }"
        :aria-selected="index === activeIndex"
        :aria-label="`第 ${index + 1} 张精选`"
        @click="scrollToSlide(index)"
      />
    </div>

    <div v-else-if="showCounter" class="featured-mobile-counter" aria-live="polite">
      {{ activeIndex + 1 }} / {{ total }}
    </div>
  </div>
</template>

<style scoped>
.featured-mobile {
  position: relative;
  padding: 10px 16px 0;
  height: calc(100svh - 57px - 45px - var(--site-bottom-nav-offset, 48px));
  min-height: 440px;
  overflow: hidden;
}

.featured-mobile-viewport {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow-y: auto;
  scroll-snap-type: y mandatory;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}

.featured-mobile-viewport::-webkit-scrollbar {
  display: none;
}

.featured-mobile-slide {
  flex: 0 0 calc(100% - clamp(76px, 14%, 110px));
  min-height: 0;
  scroll-snap-align: start;
  scroll-snap-stop: always;
  transform-origin: center top;
  transition:
    transform 300ms cubic-bezier(0.23, 1, 0.32, 1),
    opacity 260ms ease;
  transform: scale(0.975);
  opacity: 0.92;
}

.featured-mobile-slide.is-active {
  transform: scale(1);
  opacity: 1;
}

.featured-mobile-card {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 18px;
  overflow: hidden;
  text-decoration: none;
  color: var(--home-paper);
  background: var(--featured-panel-bg, #8a6f5e);
  box-shadow: 0 12px 28px rgb(74 55 47 / 16%);
}

.featured-mobile-cover {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
  display: block;
}

/* 配置了推荐人或推荐语时：底部大面积渐变遮罩，直接叠加头像/昵称/推荐语/简介/书名与标签。 */
.featured-mobile-editorial-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  padding: 46px 16px 16px;
  background: linear-gradient(
    180deg,
    rgb(var(--featured-panel-rgb, 138 111 94) / 0%) 0px,
    rgb(var(--featured-panel-rgb, 138 111 94) / 62%) 46px,
    rgb(var(--featured-panel-rgb, 138 111 94) / 92%) 86px,
    rgb(var(--featured-panel-rgb, 138 111 94) / 97%) 100%
  );
}

.featured-mobile-curator {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}

.featured-mobile-curator__avatar {
  width: 44px;
  height: 44px;
  border-radius: 9999px;
  border: 2px solid rgb(255 255 255 / 92%);
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--home-paper);
  font-size: 16px;
  font-weight: 700;
  flex-shrink: 0;
  box-shadow: 0 4px 12px rgb(32 22 18 / 28%);
}

.featured-mobile-curator__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.featured-mobile-curator__name {
  font-size: 14px;
  font-weight: 600;
  color: #fffdf8;
  text-shadow: 0 1px 6px rgb(24 16 12 / 42%);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.featured-mobile-headline-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  color: rgb(255 253 248 / 95%);
}

.featured-quote-mark {
  display: block;
  flex-shrink: 0;
}

.featured-quote-mark--open {
  width: 16px;
  height: 12px;
  margin-top: 4px;
}

.featured-mobile-headline {
  margin: 0;
  min-width: 0;
  flex: 1;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.4;
  color: #fffdf8;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.featured-mobile-synopsis-wrap {
  position: relative;
  min-height: 14px;
  margin-top: 6px;
  padding-right: 22px;
}

.featured-mobile-synopsis {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: rgb(255 250 241 / 90%);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.featured-quote-mark--close {
  position: absolute;
  right: 0;
  bottom: 2px;
  width: 14px;
  height: 10px;
  color: rgb(255 253 248 / 90%);
  transform: rotate(180deg);
}

.featured-mobile-footer {
  margin-top: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

/* 未配置文案与推荐人时的兜底态：保留清爽封面 + 底部毛玻璃缩略图作品简介栏。 */
.featured-mobile-fallback-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
}

.featured-mobile-scrim {
  height: 44px;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    rgb(var(--featured-panel-rgb, 138 111 94) / 0%) 0%,
    rgb(var(--featured-panel-rgb, 138 111 94) / 48%) 100%
  );
}

.featured-mobile-work-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  background: rgb(var(--featured-panel-rgb, 138 111 94) / 86%);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-top: 1px solid rgb(255 255 255 / 14%);
}

.featured-mobile-thumb {
  width: 48px;
  height: 64px;
  border-radius: 8px;
  overflow: hidden;
  flex-shrink: 0;
  border: 1px solid rgb(255 255 255 / 26%);
  background: rgb(255 250 241 / 12%);
  box-shadow: 0 4px 12px rgb(20 14 10 / 26%);
}

.featured-mobile-thumb__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
  display: block;
}

.featured-mobile-work-meta {
  min-width: 0;
  flex: 1;
}

.featured-mobile-work-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.featured-mobile-title {
  font-size: 15px;
  font-weight: 600;
  color: #fffdf8;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.featured-mobile-tag {
  padding: 2px 9px;
  border-radius: 6px;
  background: rgb(255 255 255 / 20%);
  color: #fffaf1;
  font-size: 11px;
  font-weight: 500;
  flex-shrink: 0;
}

.featured-mobile-fallback-desc {
  margin: 5px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: rgb(255 250 241 / 86%);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.featured-mobile-end {
  margin: 0;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: #b09c8a;
  flex-shrink: 0;
}

.featured-mobile-dots {
  position: absolute;
  right: 22px;
  top: 42%;
  transform: translateY(-50%);
  z-index: 20;
  padding: 6px 4px;
  border-radius: 9999px;
  background: rgb(58 43 36 / 34%);
  backdrop-filter: blur(6px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.featured-mobile-dot {
  width: 6px;
  height: 6px;
  padding: 0;
  border: none;
  border-radius: 9999px;
  background: rgb(255 250 241 / 48%);
  cursor: pointer;
  transition:
    height 200ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 180ms ease;
}

.featured-mobile-dot.is-active {
  height: 20px;
  background: var(--home-paper);
}

.featured-mobile-counter {
  position: absolute;
  right: 24px;
  top: 20px;
  z-index: 20;
  padding: 3px 9px;
  border-radius: 9999px;
  background: rgb(58 43 36 / 48%);
  backdrop-filter: blur(6px);
  color: var(--home-paper);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

@media (prefers-reduced-motion: reduce) {
  .featured-mobile-slide,
  .featured-mobile-dot {
    transition: none;
  }
}
</style>

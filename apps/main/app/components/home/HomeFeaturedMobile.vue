<script setup lang="ts">
import type { PublicFeaturedItem } from '@moelian/contracts/public';

const props = defineProps<{
  items: ReadonlyArray<PublicFeaturedItem>;
}>();

const activeIndex = defineModel<number>('activeIndex', { required: true });

const SLIDE_GAP_PX = 12;

const { resolveCoverSrc, handleCoverError } = useWorkCoverFallback();
const failedAvatarKeys = ref<Set<string>>(new Set());
const viewportRef = useTemplateRef<HTMLElement>('viewportRef');

const total = computed(() => props.items.length);
const showDots = computed(() => total.value > 1 && total.value <= FEATURED_MOBILE_DOT_LIMIT);
const showCounter = computed(() => total.value > FEATURED_MOBILE_DOT_LIMIT);

const resolveAvatarSrc = (item: PublicFeaturedItem): string | null => {
  const url = item.curator.avatarUrl?.trim();
  if (!url || failedAvatarKeys.value.has(url)) return null;
  return url;
};

const handleAvatarError = (url: string | null) => {
  if (!url || failedAvatarKeys.value.has(url)) return;
  const next = new Set(failedAvatarKeys.value);
  next.add(url);
  failedAvatarKeys.value = next;
};

/** 优先读取首张卡片实际渲染高度，避免 min/max-height 截断导致步长漂移。 */
const resolveSlideStepHeight = (viewport: HTMLElement): number => {
  const firstSlide = viewport.querySelector<HTMLElement>('.featured-mobile-slide');
  if (firstSlide && firstSlide.offsetHeight > 0) {
    return firstSlide.offsetHeight + SLIDE_GAP_PX;
  }
  return Math.max(1, viewport.clientHeight - 28 + SLIDE_GAP_PX);
};

const handleScroll = () => {
  const viewport = viewportRef.value;
  if (!viewport || total.value <= 1) return;
  const nextIndex = Math.round(viewport.scrollTop / resolveSlideStepHeight(viewport));
  const clamped = Math.max(0, Math.min(total.value - 1, nextIndex));
  if (clamped !== activeIndex.value) {
    activeIndex.value = clamped;
  }
};

const scrollToSlide = (index: number) => {
  const viewport = viewportRef.value;
  activeIndex.value = index;
  if (!viewport) return;
  viewport.scrollTo({
    top: index * resolveSlideStepHeight(viewport),
    behavior: 'smooth',
  });
};
</script>

<template>
  <div class="featured-mobile">
    <div ref="viewportRef" class="featured-mobile-viewport" @scroll.passive="handleScroll">
      <div class="featured-mobile-track">
        <article
          v-for="(item, index) in items"
          :key="item.work.id"
          class="featured-mobile-slide"
          :class="{ 'is-active': index === activeIndex }"
          :style="{ '--featured-panel-bg': resolveFeaturedCardTheme(index).panelBg }"
        >
          <NuxtLink :to="resolveFeaturedReadPath(item)" class="featured-mobile-card">
            <div class="featured-mobile-cover">
              <img
                :src="resolveCoverSrc(item.work.id, item.work.coverUrl)"
                :alt="`${item.work.title} 封面`"
                class="featured-mobile-cover__img"
                :loading="index === 0 ? 'eager' : 'lazy'"
                decoding="async"
                draggable="false"
                @error="handleCoverError(item.work.id)"
              />
              <div class="featured-mobile-cover__fade" aria-hidden="true" />
            </div>

            <div class="featured-mobile-panel">
              <div class="featured-mobile-curator">
                <span
                  class="featured-mobile-curator__avatar"
                  :style="{ backgroundColor: resolveFeaturedCardTheme(index).badgeBg }"
                >
                  <img
                    v-if="resolveAvatarSrc(item)"
                    :src="resolveAvatarSrc(item) ?? undefined"
                    :alt="item.curator.nickname"
                    class="featured-mobile-curator__img"
                    @error="handleAvatarError(item.curator.avatarUrl)"
                  />
                  <span v-else>{{ resolveFeaturedCuratorInitial(item.curator.nickname) }}</span>
                </span>
                <span class="featured-mobile-curator__name">{{ item.curator.nickname }}</span>
              </div>

              <div class="featured-mobile-quote">
                <svg
                  class="featured-quote-mark featured-quote-mark--open"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path :d="FEATURED_QUOTE_ICON_PATH" />
                </svg>
                <p class="featured-mobile-headline">{{ item.headline }}</p>
                <p v-if="item.work.description" class="featured-mobile-synopsis">
                  {{ item.work.description }}
                </p>
                <svg
                  class="featured-quote-mark featured-quote-mark--close"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path :d="FEATURED_QUOTE_ICON_PATH" />
                </svg>
              </div>

              <div class="featured-mobile-footer">
                <span class="featured-mobile-title">《{{ item.work.title }}》</span>
                <span v-if="resolveFeaturedPrimaryTag(item)" class="featured-mobile-tag">
                  {{ resolveFeaturedPrimaryTag(item) }}
                </span>
              </div>
            </div>
          </NuxtLink>
        </article>

        <p class="featured-mobile-end">{{ FEATURED_END_NOTICE }}</p>
      </div>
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
  padding: 12px 20px 4px;
  height: calc(100dvh - 57px - 44px - var(--site-bottom-nav-offset, 48px));
  min-height: 520px;
  max-height: 760px;
}

.featured-mobile-viewport {
  height: 100%;
  overflow-y: auto;
  scroll-snap-type: y mandatory;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}

.featured-mobile-viewport::-webkit-scrollbar {
  display: none;
}

.featured-mobile-track {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.featured-mobile-slide {
  height: calc(100dvh - 57px - 44px - var(--site-bottom-nav-offset, 48px) - 44px);
  min-height: 476px;
  max-height: 716px;
  flex-shrink: 0;
  scroll-snap-align: start;
  scroll-snap-stop: always;
  transition:
    transform 280ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 240ms ease;
  transform: scale(0.97);
  opacity: 0.84;
}

.featured-mobile-slide.is-active {
  transform: scale(1);
  opacity: 1;
}

.featured-mobile-card {
  height: 100%;
  display: flex;
  flex-direction: column;
  border-radius: 20px;
  overflow: hidden;
  text-decoration: none;
  color: var(--home-paper);
  background: var(--featured-panel-bg, #8a6f5e);
  box-shadow: 0 10px 26px rgb(74 55 47 / 16%);
}

.featured-mobile-cover {
  position: relative;
  flex: 1 1 0%;
  min-height: 0;
  overflow: hidden;
}

.featured-mobile-cover__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
  display: block;
}

.featured-mobile-cover__fade {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 84px;
  background: linear-gradient(180deg, transparent 0%, var(--featured-panel-bg, #8a6f5e) 100%);
  pointer-events: none;
}

.featured-mobile-panel {
  position: relative;
  z-index: 2;
  flex-shrink: 0;
  padding: 2px 16px 14px;
  background: var(--featured-panel-bg, #8a6f5e);
}

.featured-mobile-curator {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: -28px;
  margin-bottom: 8px;
}

.featured-mobile-curator__avatar {
  width: 44px;
  height: 44px;
  border-radius: 9999px;
  border: 2px solid rgb(255 255 255 / 90%);
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--home-paper);
  font-size: 16px;
  font-weight: 700;
  flex-shrink: 0;
  box-shadow: 0 4px 12px rgb(58 43 36 / 24%);
}

.featured-mobile-curator__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.featured-mobile-curator__name {
  font-size: 12px;
  font-weight: 600;
  color: rgb(255 250 241 / 95%);
  text-shadow: 0 1px 4px rgb(32 22 18 / 35%);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.featured-quote-mark {
  width: 12px;
  height: 12px;
  color: rgb(255 232 220 / 52%);
  display: block;
}

.featured-quote-mark--open {
  margin-bottom: 2px;
}

.featured-quote-mark--close {
  margin-left: auto;
  margin-top: 2px;
  transform: rotate(180deg);
}

.featured-mobile-headline {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.4;
  color: var(--home-paper);
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.featured-mobile-synopsis {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: rgb(255 246 238 / 86%);
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.featured-mobile-footer {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgb(255 255 255 / 18%);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.featured-mobile-title {
  font-size: 14px;
  font-weight: 600;
  color: #ffe8dc;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.featured-mobile-tag {
  padding: 2px 9px;
  border-radius: 9999px;
  background: rgb(255 250 241 / 22%);
  color: var(--home-paper);
  font-size: 11px;
  font-weight: 500;
  flex-shrink: 0;
}

.featured-mobile-end {
  margin: 0;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: #b09c8a;
  flex-shrink: 0;
}

.featured-mobile-dots {
  position: absolute;
  right: 26px;
  top: 50%;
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
  right: 28px;
  top: 24px;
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

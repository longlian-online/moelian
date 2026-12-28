<script setup lang="ts">
import type { PublicFeaturedItem } from '@moelian/contracts/public';

const props = defineProps<{
  items: ReadonlyArray<PublicFeaturedItem>;
}>();

const activeIndex = defineModel<number>('activeIndex', { required: true });

const SLIDE_GAP_PX = 14;

const { resolveCoverSrc, handleCoverError } = useWorkCoverFallback();
const failedAvatarKeys = ref<Set<string>>(new Set());
const viewportRef = useTemplateRef<HTMLElement>('viewportRef');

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
  return Math.max(1, viewport.clientHeight - 96 + SLIDE_GAP_PX);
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
        <NuxtLink :to="resolveFeaturedReadPath(item)" class="featured-mobile-card">
          <img
            :src="resolveCoverSrc(item.work.id, item.work.coverUrl)"
            :alt="`${item.work.title} 封面`"
            class="featured-mobile-cover"
            :loading="index === 0 ? 'eager' : 'lazy'"
            decoding="async"
            draggable="false"
            @error="handleCoverError(item.work.id)"
          />

          <div class="featured-mobile-overlay">
            <div v-if="hasEditorialOverlay(item)" class="featured-mobile-editorial">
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
                    @error="handleAvatarError(item.curator.avatarUrl)"
                  />
                  <span v-else>{{ resolveFeaturedCuratorInitial(item.curator.nickname) }}</span>
                </span>
                <span class="featured-mobile-curator__name">{{ item.curator.nickname }}</span>
              </div>

              <p v-if="resolveHeadline(item)" class="featured-mobile-headline">
                {{ resolveHeadline(item) }}
              </p>
            </div>
            <div v-else class="featured-mobile-scrim" aria-hidden="true" />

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
                <p class="featured-mobile-synopsis">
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
  height: calc(100dvh - 57px - 45px - var(--site-bottom-nav-offset, 48px));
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
  flex: 0 0 calc(100% - clamp(84px, 16%, 124px));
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

.featured-mobile-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
}

.featured-mobile-editorial {
  padding: 52px 16px 14px;
  background: linear-gradient(
    180deg,
    rgb(var(--featured-panel-rgb, 138 111 94) / 0%) 0%,
    rgb(var(--featured-panel-rgb, 138 111 94) / 52%) 52%,
    rgb(var(--featured-panel-rgb, 138 111 94) / 86%) 100%
  );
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

.featured-mobile-curator {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.featured-mobile-curator__avatar {
  width: 26px;
  height: 26px;
  border-radius: 9999px;
  border: 1.5px solid rgb(255 255 255 / 88%);
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--home-paper);
  font-size: 12px;
  font-weight: 700;
  flex-shrink: 0;
  box-shadow: 0 2px 8px rgb(32 22 18 / 28%);
}

.featured-mobile-curator__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.featured-mobile-curator__name {
  font-size: 13px;
  font-weight: 600;
  color: rgb(255 253 248 / 95%);
  text-shadow: 0 1px 6px rgb(24 16 12 / 42%);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.featured-mobile-headline {
  margin: 0;
  font-size: 19px;
  font-weight: 800;
  line-height: 1.32;
  color: #fffdf8;
  text-shadow: 0 2px 10px rgb(20 14 10 / 38%);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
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
  padding: 2px 8px;
  border-radius: 6px;
  background: rgb(255 255 255 / 20%);
  color: #fffaf1;
  font-size: 11px;
  font-weight: 500;
  flex-shrink: 0;
}

.featured-mobile-synopsis {
  margin: 5px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: rgb(255 250 241 / 84%);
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

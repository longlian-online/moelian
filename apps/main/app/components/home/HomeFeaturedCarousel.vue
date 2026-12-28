<script setup lang="ts">
import { ContentType } from '@moelian/contracts/common';
import type { PublicFeaturedItem } from '@moelian/contracts/public';
import defaultCover from '~/assets/images/default.webp';
import errorCover from '~/assets/images/error-default.webp';
import type { FeaturedSlotOffset } from '~/utils/featured';

const props = defineProps<{
  items: ReadonlyArray<PublicFeaturedItem>;
}>();

const activeIndex = ref(0);
const failedCoverIds = ref<Set<number>>(new Set());
const failedAvatarKeys = ref<Set<string>>(new Set());
const mobileViewportRef = useTemplateRef<HTMLElement>('mobileViewportRef');

let pointerStartX: number | null = null;
let pointerDragged = false;

const total = computed(() => props.items.length);
const hasMultiple = computed(() => total.value > 1);
const showMobileDots = computed(() => total.value > 1 && total.value <= FEATURED_MOBILE_DOT_LIMIT);
const showMobileCounter = computed(() => total.value > FEATURED_MOBILE_DOT_LIMIT);

watch(total, (nextTotal) => {
  if (nextTotal === 0) {
    activeIndex.value = 0;
  } else if (activeIndex.value >= nextTotal) {
    activeIndex.value = 0;
  }
});

const resolveCoverSrc = (item: PublicFeaturedItem): string => {
  if (failedCoverIds.value.has(item.work.id)) {
    return errorCover;
  }
  const trimmed = item.work.coverUrl?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : defaultCover;
};

const handleCoverError = (workId: number) => {
  if (failedCoverIds.value.has(workId)) return;
  const next = new Set(failedCoverIds.value);
  next.add(workId);
  failedCoverIds.value = next;
};

const resolveAvatarSrc = (item: PublicFeaturedItem): string | null => {
  const url = item.curator.avatarUrl?.trim();
  if (!url) return null;
  if (failedAvatarKeys.value.has(url)) return null;
  return url;
};

const handleAvatarError = (url: string | null) => {
  if (!url || failedAvatarKeys.value.has(url)) return;
  const next = new Set(failedAvatarKeys.value);
  next.add(url);
  failedAvatarKeys.value = next;
};

const goToSlide = (nextIndex: number) => {
  if (total.value === 0) return;
  activeIndex.value = ((nextIndex % total.value) + total.value) % total.value;
};

const prevSlide = () => goToSlide(activeIndex.value - 1);
const nextSlide = () => goToSlide(activeIndex.value + 1);

const slotOffsetOf = (index: number): FeaturedSlotOffset =>
  resolveFeaturedSlotOffset(index, activeIndex.value, total.value);

const slotOffsetClass = (offset: FeaturedSlotOffset): string => {
  if (offset === 0) return 'is-center';
  if (offset === -1) return 'is-prev';
  if (offset === 1) return 'is-next';
  if (offset === -2) return 'is-far-prev';
  if (offset === 2) return 'is-far-next';
  return 'is-hidden';
};

const handleStagePointerDown = (event: PointerEvent) => {
  if (!hasMultiple.value || event.button !== 0) return;
  pointerStartX = event.clientX;
  pointerDragged = false;
};

const handleStagePointerMove = (event: PointerEvent) => {
  if (pointerStartX === null) return;
  if (Math.abs(event.clientX - pointerStartX) > 12) {
    pointerDragged = true;
  }
};

const handleStagePointerUp = (event: PointerEvent) => {
  if (pointerStartX === null) return;
  const deltaX = event.clientX - pointerStartX;
  pointerStartX = null;
  if (Math.abs(deltaX) >= 48) {
    if (deltaX < 0) {
      nextSlide();
    } else {
      prevSlide();
    }
  }
};

const handleStagePointerCancel = () => {
  pointerStartX = null;
  pointerDragged = false;
};

const handleCenterLinkClick = (event: MouseEvent) => {
  if (pointerDragged) {
    event.preventDefault();
    pointerDragged = false;
  }
};

const handleMobileScroll = () => {
  const viewport = mobileViewportRef.value;
  if (!viewport || total.value <= 1) return;
  const slideHeight = Math.max(1, viewport.clientHeight - 28 + 12);
  const nextIndex = Math.round(viewport.scrollTop / slideHeight);
  const clamped = Math.max(0, Math.min(total.value - 1, nextIndex));
  if (clamped !== activeIndex.value) {
    activeIndex.value = clamped;
  }
};

const scrollToMobileSlide = (index: number) => {
  const viewport = mobileViewportRef.value;
  activeIndex.value = index;
  if (!viewport) return;
  const slideHeight = Math.max(1, viewport.clientHeight - 28 + 12);
  viewport.scrollTo({
    top: index * slideHeight,
    behavior: 'smooth',
  });
};
</script>

<template>
  <div class="featured-section">
    <!-- 桌面端：扇形 3D 轮播 -->
    <div class="featured-desktop">
      <div class="featured-dot-pattern featured-dot-pattern--tl" aria-hidden="true" />
      <div class="featured-dot-pattern featured-dot-pattern--br" aria-hidden="true" />

      <div
        class="featured-stage"
        @pointerdown="handleStagePointerDown"
        @pointermove="handleStagePointerMove"
        @pointerup="handleStagePointerUp"
        @pointercancel="handleStagePointerCancel"
      >
        <button
          v-if="hasMultiple"
          type="button"
          class="featured-nav-btn featured-nav-btn--prev"
          aria-label="上一张精选"
          @click="prevSlide"
        >
          ‹
        </button>

        <template v-for="(item, index) in items" :key="item.work.id">
          <div class="featured-slot" :class="slotOffsetClass(slotOffsetOf(index))">
            <NuxtLink
              v-if="slotOffsetOf(index) === 0"
              :to="resolveFeaturedReadPath(item)"
              class="featured-poster featured-poster--active"
              @click="handleCenterLinkClick"
            >
              <img
                :src="resolveCoverSrc(item)"
                :alt="`${item.work.title} 封面`"
                class="featured-poster__img"
                loading="eager"
                decoding="async"
                draggable="false"
                @error="handleCoverError(item.work.id)"
              />

              <span class="featured-type-badge">
                {{ item.work.contentType === ContentType.Novel ? '小说' : '漫画' }}
              </span>

              <div class="featured-overlay">
                <div class="featured-curator">
                  <span
                    class="featured-curator__avatar"
                    :style="{ backgroundColor: resolveFeaturedCardTheme(index).badgeBg }"
                  >
                    <img
                      v-if="resolveAvatarSrc(item)"
                      :src="resolveAvatarSrc(item) ?? undefined"
                      :alt="item.curator.nickname"
                      class="featured-curator__avatar-img"
                      @error="handleAvatarError(item.curator.avatarUrl)"
                    />
                    <span v-else>{{ resolveFeaturedCuratorInitial(item.curator.nickname) }}</span>
                  </span>
                  <span class="featured-curator__name">{{ item.curator.nickname }}</span>
                </div>

                <div class="featured-quote">
                  <svg
                    class="featured-quote-mark featured-quote-mark--open"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      d="M10 7H6a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2v2a2 2 0 0 1-2 2H5v2h1a4 4 0 0 0 4-4V7Zm10 0h-4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2v2a2 2 0 0 1-2 2h-1v2h1a4 4 0 0 0 4-4V7Z"
                    />
                  </svg>
                  <p class="featured-headline">{{ item.headline }}</p>
                  <p v-if="item.work.description" class="featured-synopsis">
                    {{ item.work.description }}
                  </p>
                  <svg
                    class="featured-quote-mark featured-quote-mark--close"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      d="M10 7H6a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2v2a2 2 0 0 1-2 2H5v2h1a4 4 0 0 0 4-4V7Zm10 0h-4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2v2a2 2 0 0 1-2 2h-1v2h1a4 4 0 0 0 4-4V7Z"
                    />
                  </svg>
                </div>

                <div class="featured-footer">
                  <span class="featured-work-title">《{{ item.work.title }}》</span>
                  <span v-if="resolveFeaturedPrimaryTag(item)" class="featured-tag-pill">
                    {{ resolveFeaturedPrimaryTag(item) }}
                  </span>
                </div>
              </div>
            </NuxtLink>

            <button
              v-else
              type="button"
              class="featured-poster featured-poster--side"
              :tabindex="slotOffsetOf(index) === null ? -1 : 0"
              :aria-label="`切换到精选作品《${item.work.title}》`"
              @click="goToSlide(index)"
            >
              <img
                :src="resolveCoverSrc(item)"
                :alt="`${item.work.title} 封面`"
                class="featured-poster__img"
                loading="lazy"
                decoding="async"
                draggable="false"
                @error="handleCoverError(item.work.id)"
              />
              <span class="featured-slot-dimmer" aria-hidden="true" />
            </button>
          </div>
        </template>

        <button
          v-if="hasMultiple"
          type="button"
          class="featured-nav-btn featured-nav-btn--next"
          aria-label="下一张精选"
          @click="nextSlide"
        >
          ›
        </button>
      </div>

      <div v-if="hasMultiple" class="featured-dots" role="tablist" aria-label="精选轮播切换">
        <button
          v-for="(item, index) in items"
          :key="item.work.id"
          type="button"
          role="tab"
          class="featured-dot"
          :class="{ 'is-active': index === activeIndex }"
          :aria-selected="index === activeIndex"
          :aria-label="`第 ${index + 1} 张精选：${item.work.title}`"
          @click="goToSlide(index)"
        />
      </div>
    </div>

    <!-- 移动端：全屏纵向滑动精选流 -->
    <div class="featured-mobile">
      <div
        ref="mobileViewportRef"
        class="featured-mobile-viewport"
        @scroll.passive="handleMobileScroll"
      >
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
                  :src="resolveCoverSrc(item)"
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
                      class="featured-curator__avatar-img"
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
                    <path
                      d="M10 7H6a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2v2a2 2 0 0 1-2 2H5v2h1a4 4 0 0 0 4-4V7Zm10 0h-4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2v2a2 2 0 0 1-2 2h-1v2h1a4 4 0 0 0 4-4V7Z"
                    />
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
                    <path
                      d="M10 7H6a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2v2a2 2 0 0 1-2 2H5v2h1a4 4 0 0 0 4-4V7Zm10 0h-4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2v2a2 2 0 0 1-2 2h-1v2h1a4 4 0 0 0 4-4V7Z"
                    />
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

      <div
        v-if="showMobileDots"
        class="featured-mobile-dots"
        role="tablist"
        aria-label="精选切换进度"
      >
        <button
          v-for="(item, index) in items"
          :key="item.work.id"
          type="button"
          role="tab"
          class="featured-mobile-dot"
          :class="{ 'is-active': index === activeIndex }"
          :aria-selected="index === activeIndex"
          :aria-label="`第 ${index + 1} 张精选`"
          @click="scrollToMobileSlide(index)"
        />
      </div>

      <div v-else-if="showMobileCounter" class="featured-mobile-counter" aria-live="polite">
        {{ activeIndex + 1 }} / {{ total }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.featured-section {
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  padding: 20px 24px 16px;
}

.featured-desktop {
  position: relative;
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid #e6d7c4;
  background: linear-gradient(135deg, #fffdf8 0%, #f8f1e6 55%, #f4ebe1 100%);
  box-shadow: 0 8px 24px rgba(102, 74, 58, 0.08);
  padding: 24px;
}

.featured-dot-pattern {
  position: absolute;
  width: 180px;
  height: 180px;
  background-image: radial-gradient(rgba(155, 134, 116, 0.22) 1.2px, transparent 1.2px);
  background-size: 14px 14px;
  pointer-events: none;
  opacity: 0.65;
}

.featured-dot-pattern--tl {
  top: 0;
  left: 0;
  mask-image: radial-gradient(circle at top left, #000 0%, transparent 72%);
}

.featured-dot-pattern--br {
  right: 0;
  bottom: 0;
  mask-image: radial-gradient(circle at bottom right, #000 0%, transparent 72%);
}

.featured-stage {
  position: relative;
  height: 412px;
  user-select: none;
  touch-action: pan-y;
}

.featured-slot {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 268px;
  height: 372px;
  transition:
    transform 280ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 240ms ease,
    filter 240ms ease;
  will-change: transform, opacity;
}

.featured-slot.is-center {
  transform: translate3d(-50%, -50%, 0) scale(1) rotate(0deg);
  opacity: 1;
  z-index: 30;
}

.featured-slot.is-prev {
  transform: translate3d(calc(-50% - 252px), calc(-50% + 22px), 0) scale(0.88) rotate(-7.5deg);
  opacity: 0.86;
  z-index: 18;
}

.featured-slot.is-next {
  transform: translate3d(calc(-50% + 252px), calc(-50% + 22px), 0) scale(0.88) rotate(7.5deg);
  opacity: 0.86;
  z-index: 18;
}

.featured-slot.is-far-prev {
  transform: translate3d(calc(-50% - 460px), calc(-50% + 54px), 0) scale(0.75) rotate(-13.5deg);
  opacity: 0.58;
  z-index: 8;
}

.featured-slot.is-far-next {
  transform: translate3d(calc(-50% + 460px), calc(-50% + 54px), 0) scale(0.75) rotate(13.5deg);
  opacity: 0.58;
  z-index: 8;
}

.featured-slot.is-hidden {
  transform: translate3d(-50%, -50%, 0) scale(0.65);
  opacity: 0;
  pointer-events: none;
  z-index: 1;
}

.featured-poster {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  padding: 5px;
  border-radius: 16px;
  overflow: hidden;
  text-decoration: none;
  color: #fffaf1;
  background: #fffdf8;
  border: 1px solid #e6dacb;
  box-shadow: 0 18px 38px rgba(74, 55, 47, 0.22);
}

.featured-poster--active {
  cursor: pointer;
}

.featured-poster--side {
  cursor: pointer;
  background: #e8e2d5;
  box-shadow: 0 12px 26px rgba(74, 55, 47, 0.14);
}

.featured-poster__img {
  width: 100%;
  height: 100%;
  border-radius: 12px;
  object-fit: cover;
  object-position: top;
  display: block;
}

.featured-slot-dimmer {
  position: absolute;
  inset: 5px;
  border-radius: 12px;
  background: rgba(74, 55, 47, 0.16);
  pointer-events: none;
}

.featured-type-badge {
  position: absolute;
  top: 14px;
  left: 14px;
  z-index: 2;
  padding: 3px 9px;
  border-radius: 9999px;
  background: rgba(58, 43, 36, 0.74);
  backdrop-filter: blur(8px);
  color: #fffaf1;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
}

.featured-overlay {
  position: absolute;
  left: 5px;
  right: 5px;
  bottom: 5px;
  z-index: 2;
  padding: 12px 13px 11px;
  border-radius: 0 0 12px 12px;
  background: linear-gradient(180deg, rgba(38, 27, 22, 0.62) 0%, rgba(32, 22, 18, 0.92) 100%);
  backdrop-filter: blur(8px);
  text-align: left;
}

.featured-curator {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 6px;
}

.featured-curator__avatar {
  width: 24px;
  height: 24px;
  border-radius: 9999px;
  border: 1.5px solid rgba(255, 250, 241, 0.85);
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #fffdf8;
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
}

.featured-curator__avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.featured-curator__name {
  font-size: 11px;
  font-weight: 600;
  color: rgba(255, 248, 240, 0.92);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.featured-quote {
  position: relative;
}

.featured-quote-mark {
  width: 12px;
  height: 12px;
  color: rgba(255, 232, 220, 0.52);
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

.featured-headline {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.38;
  color: #fffdf8;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.featured-synopsis {
  margin: 3px 0 0;
  font-size: 10.5px;
  line-height: 1.48;
  color: rgba(255, 244, 236, 0.82);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.featured-footer {
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid rgba(255, 255, 255, 0.16);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.featured-work-title {
  font-size: 12px;
  font-weight: 600;
  color: #ffe8dc;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.featured-tag-pill {
  padding: 2px 7px;
  border-radius: 9999px;
  background: rgba(255, 250, 241, 0.22);
  color: #fffdf8;
  font-size: 10px;
  font-weight: 500;
  flex-shrink: 0;
}

.featured-nav-btn {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 35;
  width: 40px;
  height: 40px;
  border-radius: 9999px;
  border: none;
  background: #5a463d;
  color: #fffaf1;
  font-size: 22px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 6px 16px rgba(74, 55, 47, 0.22);
  transition:
    background-color 160ms ease,
    transform 160ms ease;
}

.featured-nav-btn:hover {
  background: #46352e;
}

.featured-nav-btn:active {
  transform: translateY(-50%) scale(0.94);
}

.featured-nav-btn--prev {
  left: 12px;
}

.featured-nav-btn--next {
  right: 12px;
}

.featured-dots {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.featured-dot {
  width: 8px;
  height: 8px;
  padding: 0;
  border: none;
  border-radius: 9999px;
  background: #dcd0c0;
  cursor: pointer;
  transition:
    width 200ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 180ms ease;
}

.featured-dot.is-active {
  width: 26px;
  background: #c68d85;
}

.featured-mobile {
  display: none;
}

@media (max-width: 760px) {
  .featured-section {
    padding: 0;
    max-width: none;
  }

  .featured-desktop {
    display: none;
  }

  .featured-mobile {
    display: block;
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
    color: #fffdf8;
    background: var(--featured-panel-bg, #8a6f5e);
    box-shadow: 0 10px 26px rgba(74, 55, 47, 0.16);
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
    border: 2px solid rgba(255, 255, 255, 0.9);
    overflow: hidden;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: #fffdf8;
    font-size: 16px;
    font-weight: 700;
    flex-shrink: 0;
    box-shadow: 0 4px 12px rgba(58, 43, 36, 0.24);
  }

  .featured-mobile-curator__name {
    font-size: 12px;
    font-weight: 600;
    color: rgba(255, 250, 241, 0.95);
    text-shadow: 0 1px 4px rgba(32, 22, 18, 0.35);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .featured-mobile-quote {
    position: relative;
  }

  .featured-mobile-headline {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    line-height: 1.4;
    color: #fffdf8;
    display: -webkit-box;
    -webkit-line-clamp: 1;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .featured-mobile-synopsis {
    margin: 4px 0 0;
    font-size: 12px;
    line-height: 1.55;
    color: rgba(255, 246, 238, 0.86);
    display: -webkit-box;
    -webkit-line-clamp: 4;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .featured-mobile-footer {
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px solid rgba(255, 255, 255, 0.18);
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
    background: rgba(255, 250, 241, 0.22);
    color: #fffdf8;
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
    background: rgba(58, 43, 36, 0.34);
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
    background: rgba(255, 250, 241, 0.48);
    cursor: pointer;
    transition:
      height 200ms cubic-bezier(0.22, 1, 0.36, 1),
      background-color 180ms ease;
  }

  .featured-mobile-dot.is-active {
    height: 20px;
    background: #fffdf8;
  }

  .featured-mobile-counter {
    position: absolute;
    right: 28px;
    top: 24px;
    z-index: 20;
    padding: 3px 9px;
    border-radius: 9999px;
    background: rgba(58, 43, 36, 0.48);
    backdrop-filter: blur(6px);
    color: #fffdf8;
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
}

@media (prefers-reduced-motion: reduce) {
  .featured-slot,
  .featured-dot,
  .featured-nav-btn,
  .featured-mobile-slide,
  .featured-mobile-dot {
    transition: none;
  }
}
</style>

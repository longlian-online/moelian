<script setup lang="ts">
import { ContentType } from '@moelian/contracts/common';
import type { PublicFeaturedItem } from '@moelian/contracts/public';
import {
  FEATURED_QUOTE_ICON_PATH,
  FEATURED_QUOTE_ICON_VIEW_BOX,
  resolveFeaturedCardTheme,
  resolveFeaturedCuratorInitial,
  resolveFeaturedPrimaryTag,
  resolveFeaturedSlotOffset,
} from '~/lib/home/featured';
import type { FeaturedSlotOffset } from '~/lib/home/featured';

const props = defineProps<{
  items: ReadonlyArray<PublicFeaturedItem>;
}>();

const activeIndex = defineModel<number>('activeIndex', { required: true });

const { isMobile } = useDevice();
const { resolveCoverSrc, handleCoverError } = useWorkCoverFallback();
const failedAvatarKeys = ref<Set<string>>(new Set());
const dragOffsetX = ref(0);
const isDragging = ref(false);

const DRAG_MAX_OFFSET_PX = 36;
const DRAG_DAMPING = 0.22;
const DRAG_DISTANCE_THRESHOLD_PX = 48;
const DRAG_FLICK_MIN_PX = 20;
const DRAG_FLICK_VELOCITY = 0.28;
const AUTOPLAY_INTERVAL_MS = 5000;

let activePointerId: number | null = null;
let pointerStartX: number | null = null;
let pointerStartTime = 0;
let pointerDragged = false;
let clearDragFlagFrame = 0;
let windowListenersAttached = false;
let autoplayTimer: ReturnType<typeof setTimeout> | undefined;
let isHovered = false;
let isFocused = false;
let isPageHidden = false;
let prefersReducedMotion = false;
let reducedMotionMediaQuery: MediaQueryList | null = null;

const total = computed(() => props.items.length);
const hasMultiple = computed(() => total.value > 1);
const stageStyle = computed(() => {
  const rotationDeg = Math.max(-2.5, Math.min(2.5, dragOffsetX.value * 0.068));
  return {
    '--featured-drag-x': `${dragOffsetX.value}px`,
    '--featured-drag-rot': `${rotationDeg}deg`,
  };
});

const cancelClearDragFlag = () => {
  if (clearDragFlagFrame !== 0 && import.meta.client) {
    window.cancelAnimationFrame(clearDragFlagFrame);
    clearDragFlagFrame = 0;
  }
};

const scheduleClearDragFlag = () => {
  cancelClearDragFlag();
  if (!import.meta.client || !pointerDragged) return;
  clearDragFlagFrame = window.requestAnimationFrame(() => {
    clearDragFlagFrame = 0;
    pointerDragged = false;
  });
};

const resolveHeadline = (item: PublicFeaturedItem): string | null => {
  const trimmed = item.headline?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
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

const clearAutoplayTimer = () => {
  if (autoplayTimer !== undefined) {
    clearTimeout(autoplayTimer);
    autoplayTimer = undefined;
  }
};

const canAutoplay = () =>
  import.meta.client &&
  hasMultiple.value &&
  !isHovered &&
  !isFocused &&
  !isDragging.value &&
  !isPageHidden &&
  !isMobile.value &&
  !prefersReducedMotion;

const goToSlide = (nextIndex: number) => {
  if (total.value === 0) return;
  activeIndex.value = ((nextIndex % total.value) + total.value) % total.value;
};

const syncAutoplay = () => {
  clearAutoplayTimer();
  if (!canAutoplay()) return;
  autoplayTimer = setTimeout(() => {
    autoplayTimer = undefined;
    if (!canAutoplay()) return;
    goToSlide(activeIndex.value + 1);
    syncAutoplay();
  }, AUTOPLAY_INTERVAL_MS);
};

const selectSlide = (nextIndex: number) => {
  goToSlide(nextIndex);
  syncAutoplay();
};

const prevSlide = () => selectSlide(activeIndex.value - 1);
const nextSlide = () => selectSlide(activeIndex.value + 1);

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

const resetDragState = () => {
  activePointerId = null;
  pointerStartX = null;
  pointerStartTime = 0;
  isDragging.value = false;
  dragOffsetX.value = 0;
};

let detachWindowPointerListeners = () => {};

const handleWindowPointerMove = (event: PointerEvent) => {
  if (pointerStartX === null) return;
  if (activePointerId !== null && event.pointerId !== activePointerId) return;
  const rawDeltaX = event.clientX - pointerStartX;
  if (Math.abs(rawDeltaX) > 6) {
    isDragging.value = true;
    dragOffsetX.value = Math.max(
      -DRAG_MAX_OFFSET_PX,
      Math.min(DRAG_MAX_OFFSET_PX, rawDeltaX * DRAG_DAMPING),
    );
  }
  if (Math.abs(rawDeltaX) > 12) {
    pointerDragged = true;
  }
};

const handleWindowPointerUp = (event: PointerEvent) => {
  if (pointerStartX === null) return;
  if (activePointerId !== null && event.pointerId !== activePointerId) return;
  const deltaX = event.clientX - pointerStartX;
  const elapsedMs = Math.max(1, performance.now() - pointerStartTime);
  const velocity = Math.abs(deltaX) / elapsedMs;
  detachWindowPointerListeners();
  resetDragState();
  scheduleClearDragFlag();

  if (
    Math.abs(deltaX) >= DRAG_DISTANCE_THRESHOLD_PX ||
    (Math.abs(deltaX) >= DRAG_FLICK_MIN_PX && velocity > DRAG_FLICK_VELOCITY)
  ) {
    if (deltaX < 0) nextSlide();
    else prevSlide();
  }
};

const handleWindowPointerCancel = (event: PointerEvent) => {
  if (activePointerId !== null && event.pointerId !== activePointerId) return;
  detachWindowPointerListeners();
  resetDragState();
  cancelClearDragFlag();
  pointerDragged = false;
};

detachWindowPointerListeners = () => {
  if (!import.meta.client || !windowListenersAttached) return;
  windowListenersAttached = false;
  window.removeEventListener('pointermove', handleWindowPointerMove);
  window.removeEventListener('pointerup', handleWindowPointerUp);
  window.removeEventListener('pointercancel', handleWindowPointerCancel);
};

const attachWindowPointerListeners = () => {
  if (!import.meta.client || windowListenersAttached) return;
  windowListenersAttached = true;
  window.addEventListener('pointermove', handleWindowPointerMove);
  window.addEventListener('pointerup', handleWindowPointerUp);
  window.addEventListener('pointercancel', handleWindowPointerCancel);
};

const handleStagePointerDown = (event: PointerEvent) => {
  if (!hasMultiple.value || event.button !== 0) return;
  if (activePointerId !== null && event.pointerId !== activePointerId) return;
  cancelClearDragFlag();
  activePointerId = event.pointerId;
  pointerStartX = event.clientX;
  pointerStartTime = performance.now();
  pointerDragged = false;
  isDragging.value = false;
  dragOffsetX.value = 0;
  attachWindowPointerListeners();
};

const handleDesktopKeydown = (event: KeyboardEvent) => {
  if (!hasMultiple.value) return;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    prevSlide();
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    nextSlide();
  }
};

const handlePosterClick = (event: MouseEvent, index: number) => {
  if (pointerDragged) {
    event.preventDefault();
    cancelClearDragFlag();
    pointerDragged = false;
    return;
  }
  if (slotOffsetOf(index) !== 0) {
    event.preventDefault();
    selectSlide(index);
  }
};

const handleDesktopPointerEnter = () => {
  isHovered = true;
  clearAutoplayTimer();
};

const handleDesktopPointerLeave = () => {
  isHovered = false;
  syncAutoplay();
};

const handleDesktopFocusIn = () => {
  isFocused = true;
  clearAutoplayTimer();
};

const handleDesktopFocusOut = (event: FocusEvent) => {
  if (
    event.currentTarget instanceof HTMLElement &&
    event.relatedTarget instanceof Node &&
    event.currentTarget.contains(event.relatedTarget)
  ) {
    return;
  }
  isFocused = false;
  syncAutoplay();
};

const handleVisibilityChange = () => {
  isPageHidden = document.hidden;
  syncAutoplay();
};

const handleMediaChange = () => {
  prefersReducedMotion = reducedMotionMediaQuery?.matches ?? false;
  syncAutoplay();
};

watch([hasMultiple, isDragging, isMobile], () => {
  syncAutoplay();
});

onMounted(() => {
  if (!import.meta.client) return;
  isPageHidden = document.hidden;
  if (typeof window.matchMedia === 'function') {
    reducedMotionMediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    prefersReducedMotion = reducedMotionMediaQuery.matches;
    reducedMotionMediaQuery.addEventListener('change', handleMediaChange);
  }
  document.addEventListener('visibilitychange', handleVisibilityChange);
  syncAutoplay();
});

onBeforeUnmount(() => {
  clearAutoplayTimer();
  reducedMotionMediaQuery?.removeEventListener('change', handleMediaChange);
  if (import.meta.client) {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  }
  detachWindowPointerListeners();
  resetDragState();
  cancelClearDragFlag();
});
</script>

<template>
  <div
    class="featured-desktop home-paper-card"
    @pointerenter="handleDesktopPointerEnter"
    @pointerleave="handleDesktopPointerLeave"
    @focusin="handleDesktopFocusIn"
    @focusout="handleDesktopFocusOut"
  >
    <div class="home-dot-pattern featured-dot-pattern--tl" aria-hidden="true" />
    <div class="home-dot-pattern featured-dot-pattern--br" aria-hidden="true" />

    <div
      class="featured-stage"
      :class="{ 'is-dragging': isDragging }"
      :style="stageStyle"
      @pointerdown="handleStagePointerDown"
    >
      <button
        v-if="hasMultiple"
        type="button"
        class="featured-nav-btn featured-nav-btn--prev"
        aria-label="上一张精选"
        @pointerdown.stop
        @click="prevSlide"
      >
        ‹
      </button>

      <div
        v-for="(item, index) in items"
        :key="item.work.id"
        class="featured-slot"
        :class="slotOffsetClass(slotOffsetOf(index))"
        :aria-hidden="slotOffsetOf(index) === null ? 'true' : undefined"
        :inert="slotOffsetOf(index) === null"
      >
        <NuxtLink
          :to="resolveChapterReadPath(item.work, item.firstChapterId)"
          class="featured-poster"
          :class="slotOffsetOf(index) === 0 ? 'featured-poster--active' : 'featured-poster--side'"
          :tabindex="slotOffsetOf(index) === null ? -1 : 0"
          :aria-label="
            slotOffsetOf(index) === 0 ? undefined : `切换到精选作品《${item.work.title}》`
          "
          @click="handlePosterClick($event, index)"
        >
          <img
            :src="resolveCoverSrc(item.work.id, item.work.coverUrl)"
            :alt="`${item.work.title} 封面`"
            class="featured-poster__img"
            :loading="index === 0 && !isMobile ? 'eager' : 'lazy'"
            decoding="async"
            draggable="false"
            @error="handleCoverError(item.work.id)"
          />

          <span class="featured-slot-dimmer" aria-hidden="true" />

          <span class="featured-type-badge">
            {{ item.work.contentType === ContentType.Novel ? '小说' : '漫画' }}
          </span>

          <div class="featured-overlay" :aria-hidden="slotOffsetOf(index) !== 0 || undefined">
            <div v-if="item.curator !== null" class="featured-curator">
              <span
                class="featured-curator__avatar"
                :style="{ backgroundColor: resolveFeaturedCardTheme(index).badgeBg }"
              >
                <img
                  v-if="resolveAvatarSrc(item)"
                  :src="resolveAvatarSrc(item) ?? undefined"
                  :alt="item.curator.nickname"
                  class="featured-curator__avatar-img"
                  loading="lazy"
                  decoding="async"
                  @error="handleAvatarError(item.curator.avatarUrl)"
                />
                <span v-else>{{ resolveFeaturedCuratorInitial(item.curator.nickname) }}</span>
              </span>
              <span class="featured-curator__name">{{ item.curator.nickname }}</span>
            </div>

            <div v-if="resolveHeadline(item) || item.work.description" class="featured-quote">
              <div v-if="resolveHeadline(item)" class="featured-headline-row">
                <svg
                  class="featured-quote-mark featured-quote-mark--open"
                  :viewBox="FEATURED_QUOTE_ICON_VIEW_BOX"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path :d="FEATURED_QUOTE_ICON_PATH" />
                </svg>
                <p class="featured-headline">{{ resolveHeadline(item) }}</p>
              </div>
              <div v-if="resolveHeadline(item)" class="featured-synopsis-wrap">
                <p v-if="item.work.description" class="featured-synopsis">
                  {{ item.work.description }}
                </p>
                <svg
                  class="featured-quote-mark featured-quote-mark--close"
                  :viewBox="FEATURED_QUOTE_ICON_VIEW_BOX"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path :d="FEATURED_QUOTE_ICON_PATH" />
                </svg>
              </div>
              <p v-else-if="item.work.description" class="featured-synopsis">
                “{{ item.work.description }}”
              </p>
            </div>

            <div class="featured-footer">
              <span class="featured-work-title">《{{ item.work.title }}》</span>
              <span v-if="resolveFeaturedPrimaryTag(item)" class="featured-tag-pill">
                {{ resolveFeaturedPrimaryTag(item) }}
              </span>
            </div>
          </div>
        </NuxtLink>
      </div>

      <button
        v-if="hasMultiple"
        type="button"
        class="featured-nav-btn featured-nav-btn--next"
        aria-label="下一张精选"
        @pointerdown.stop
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
        @click="selectSlide(index)"
        @keydown="handleDesktopKeydown"
      />
    </div>
  </div>
</template>

<style scoped>
.featured-desktop {
  overflow: hidden;
  background: linear-gradient(135deg, #fffdf8 0%, #f8f1e6 55%, #f4ebe1 100%);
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
    transform 560ms cubic-bezier(0.25, 0.85, 0.3, 1),
    opacity 460ms cubic-bezier(0.25, 0.85, 0.3, 1);
  will-change: transform, opacity;
}

.featured-stage.is-dragging .featured-slot {
  transition: none;
}

.featured-slot.is-center {
  transform: translate3d(calc(-50% + var(--featured-drag-x, 0px)), -50%, 0) scale(1)
    rotate(var(--featured-drag-rot, 0deg));
  opacity: 1;
  z-index: 30;
}

.featured-slot.is-prev {
  transform: translate3d(
      calc(-50% - 252px + var(--featured-drag-x, 0px) * 0.55),
      calc(-50% + 22px),
      0
    )
    scale(0.88) rotate(calc(-7.5deg + var(--featured-drag-rot, 0deg) * 0.4));
  opacity: 0.86;
  z-index: 18;
}

.featured-slot.is-next {
  transform: translate3d(
      calc(-50% + 252px + var(--featured-drag-x, 0px) * 0.55),
      calc(-50% + 22px),
      0
    )
    scale(0.88) rotate(calc(7.5deg + var(--featured-drag-rot, 0deg) * 0.4));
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

@media (hover: hover) and (pointer: fine) {
  .featured-stage:not(.is-dragging) .featured-slot.is-prev:hover {
    opacity: 0.96;
    transform: translate3d(calc(-50% - 252px), calc(-50% + 18px), 0) scale(0.89) rotate(-7deg);
  }

  .featured-stage:not(.is-dragging) .featured-slot.is-next:hover {
    opacity: 0.96;
    transform: translate3d(calc(-50% + 252px), calc(-50% + 18px), 0) scale(0.89) rotate(7deg);
  }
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
  background: var(--home-paper);
  border: 1px solid #e6dacb;
  box-shadow: 0 18px 38px rgb(74 55 47 / 22%);
  cursor: pointer;
  transition:
    background-color 420ms ease,
    box-shadow 460ms ease,
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1);
}

.featured-poster--side {
  background: #e8e2d5;
  box-shadow: 0 12px 26px rgb(74 55 47 / 14%);
}

.featured-poster--side:active {
  transform: scale(0.985);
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
  z-index: 1;
  border-radius: 12px;
  background: rgb(74 55 47 / 16%);
  opacity: 0;
  pointer-events: none;
  transition: opacity 420ms ease;
}

.featured-poster--side .featured-slot-dimmer {
  opacity: 1;
}

.featured-type-badge {
  position: absolute;
  top: 14px;
  left: 14px;
  z-index: 2;
  padding: 3px 9px;
  border-radius: 9999px;
  background: rgb(58 43 36 / 74%);
  backdrop-filter: blur(8px);
  color: #fffaf1;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
  opacity: 1;
  transform: translateY(0);
  transition:
    opacity 360ms ease,
    transform 420ms cubic-bezier(0.25, 0.85, 0.3, 1);
}

.featured-poster--side .featured-type-badge {
  opacity: 0;
  transform: translateY(-4px);
  pointer-events: none;
}

.featured-overlay {
  position: absolute;
  left: 5px;
  right: 5px;
  bottom: 5px;
  z-index: 2;
  padding: 10px 14px;
  border-top: 1px solid rgb(255 250 241 / 14%);
  border-radius: 0 0 12px 12px;
  background: linear-gradient(
    180deg,
    rgb(38 27 22 / 56%) 0%,
    rgb(38 27 22 / 78%) 40%,
    rgb(32 22 18 / 92%) 100%
  );
  backdrop-filter: blur(8px);
  text-align: left;
  opacity: 1;
  transform: translateY(0);
  transition:
    opacity 380ms ease,
    transform 460ms cubic-bezier(0.25, 0.85, 0.3, 1);
}

.featured-poster--side .featured-overlay {
  opacity: 0;
  transform: translateY(10px);
  pointer-events: none;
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
  border: 1.5px solid rgb(255 250 241 / 85%);
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--home-paper);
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
  color: rgb(255 248 240 / 92%);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.featured-headline-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  color: rgb(255 250 241 / 92%);
}

.featured-quote-mark {
  display: block;
  flex-shrink: 0;
}

.featured-quote-mark--open {
  width: 14px;
  height: 10px;
  margin-top: 3px;
}

.featured-synopsis-wrap {
  position: relative;
  min-height: 10px;
  margin-top: 4px;
  padding-right: 18px;
}

.featured-quote-mark--close {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 12px;
  height: 9px;
  color: rgb(255 250 241 / 85%);
  transform: rotate(180deg);
}

.featured-headline {
  margin: 0;
  min-width: 0;
  flex: 1;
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
  margin: 0;
  font-size: 10.5px;
  line-height: 1.48;
  color: rgb(255 250 241 / 84%);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.featured-footer {
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid rgb(255 255 255 / 16%);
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
  border-radius: 6px;
  background: rgb(255 250 241 / 22%);
  color: #fffaf1;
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
  background: var(--home-ink-sub);
  color: #fffaf1;
  font-size: 22px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 6px 16px rgb(74 55 47 / 22%);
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
    width 420ms cubic-bezier(0.25, 0.85, 0.3, 1),
    background-color 320ms ease;
}

.featured-dot.is-active {
  width: 26px;
  background: var(--home-rose);
}

@media (prefers-reduced-motion: reduce) {
  .featured-slot {
    transition: opacity 160ms ease;
  }

  .featured-slot.is-center {
    transform: translate3d(-50%, -50%, 0) scale(1) rotate(0deg);
  }

  .featured-slot.is-prev,
  .featured-stage:not(.is-dragging) .featured-slot.is-prev:hover {
    transform: translate3d(calc(-50% - 252px), calc(-50% + 22px), 0) scale(0.88) rotate(-7.5deg);
  }

  .featured-slot.is-next,
  .featured-stage:not(.is-dragging) .featured-slot.is-next:hover {
    transform: translate3d(calc(-50% + 252px), calc(-50% + 22px), 0) scale(0.88) rotate(7.5deg);
  }

  .featured-dot,
  .featured-nav-btn,
  .featured-poster,
  .featured-slot-dimmer,
  .featured-type-badge,
  .featured-overlay {
    transition:
      opacity 140ms ease,
      background-color 140ms ease;
  }

  .featured-poster--side .featured-type-badge,
  .featured-poster--side .featured-overlay {
    transform: none;
  }
}
</style>

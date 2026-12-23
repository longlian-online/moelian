<script setup lang="ts">
import { THEME_PULL_SWITCH_STORAGE_KEY, THEME_PULL_SWITCH_STYLE_ID } from '#shared/constants/theme';

const TOGGLE_TRIGGER_DISTANCE = 40;
const MAX_DRAG_DISTANCE = 110;
const CLICK_DRAG_TOLERANCE = 6;
const CLICK_BOUNCE_DISTANCE = 26;
const HORIZONTAL_EDGE_MARGIN = 8;

const { isSeasonalActive, toggleSeasonalTheme } = useSiteTheme();
const { isMobile } = useDevice();

const switchElement = useTemplateRef<HTMLElement>('switchElement');
const pullOffset = ref(0);
const rightOffset = ref<number | null>(null);
const dragAxis = ref<'none' | 'x' | 'y'>('none');
const isPulling = ref(false);
const isHovered = ref(false);
const activePointerId = ref<number | null>(null);
const startX = ref(0);
const startY = ref(0);
const startRight = ref(0);
const maxDelta = ref(0);
let bounceTimer: ReturnType<typeof setTimeout> | undefined;

const isDraggingX = computed(() => isPulling.value && dragAxis.value === 'x');
const pinnedVisible = computed(() => isPulling.value || isHovered.value);
const ornamentVisible = useScrollReveal(true, {
  showAtTop: () => (isMobile.value ? 56 : 64),
  alwaysVisible: pinnedVisible,
  clampToDocument: true,
  animationFrame: true,
});

const showHint = computed(() => isPulling.value || isHovered.value);
const hintLabel = computed(() => {
  if (isDraggingX.value) return '松手固定';
  if (isPulling.value && pullOffset.value >= TOGGLE_TRIGGER_DISTANCE) return '松手切换';
  return isSeasonalActive.value ? '下拉关闭' : '下拉开启';
});
const ariaLabel = computed(() => (isSeasonalActive.value ? '关闭圣诞模式' : '开启圣诞模式'));

const resolveHorizontalBounds = () => {
  const measuredWidth = switchElement.value?.offsetWidth ?? 0;
  const width = measuredWidth > 0 ? measuredWidth : isMobile.value ? 72 : 92;
  const maxRight = Math.max(
    HORIZONTAL_EDGE_MARGIN,
    getLayoutViewportWidth() - width - HORIZONTAL_EDGE_MARGIN,
  );
  return { minRight: HORIZONTAL_EDGE_MARGIN, maxRight };
};

const clampRight = (value: number) => {
  const { minRight, maxRight } = resolveHorizontalBounds();
  return Math.round(Math.min(maxRight, Math.max(minRight, value)));
};

const syncPullSwitchRatioStyle = (ratioText: string) => {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.pullSwitchPositioned = '1';
  let styleEl = document.getElementById(THEME_PULL_SWITCH_STYLE_ID);
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = THEME_PULL_SWITCH_STYLE_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `:root{--moelian-pull-switch-x-ratio:${ratioText}}`;
};

const persistRightRatio = (value: number) => {
  const { minRight, maxRight } = resolveHorizontalBounds();
  const span = maxRight - minRight;
  const ratio = span > 0 ? Math.min(1, Math.max(0, (value - minRight) / span)) : 0;
  const ratioText = ratio.toFixed(4);
  syncPullSwitchRatioStyle(ratioText);
  try {
    window.localStorage.setItem(THEME_PULL_SWITCH_STORAGE_KEY, ratioText);
  } catch {
    // 忽略隐私模式或存储受限异常
  }
};

const clearBounceTimer = () => {
  if (bounceTimer !== undefined) {
    clearTimeout(bounceTimer);
    bounceTimer = undefined;
  }
};

const triggerBounceToggle = () => {
  clearBounceTimer();
  pullOffset.value = CLICK_BOUNCE_DISTANCE;
  bounceTimer = setTimeout(() => {
    pullOffset.value = 0;
    toggleSeasonalTheme();
    bounceTimer = undefined;
  }, 150);
};

const onPointerDown = (event: PointerEvent) => {
  if (event.button !== 0 && event.pointerType === 'mouse') return;
  clearBounceTimer();
  activePointerId.value = event.pointerId;
  startX.value = event.clientX;
  startY.value = event.clientY;
  maxDelta.value = 0;
  dragAxis.value = 'none';
  if (switchElement.value) {
    const rect = switchElement.value.getBoundingClientRect();
    startRight.value = getLayoutViewportWidth() - rect.right;
  } else {
    startRight.value = rightOffset.value ?? (isMobile.value ? 46 : 16);
  }
  isPulling.value = true;
  if (event.currentTarget instanceof HTMLElement) {
    event.currentTarget.setPointerCapture(event.pointerId);
  }
};

const onPointerMove = (event: PointerEvent) => {
  if (!isPulling.value || activePointerId.value !== event.pointerId) return;
  const deltaX = event.clientX - startX.value;
  const deltaY = event.clientY - startY.value;
  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);
  maxDelta.value = Math.max(maxDelta.value, absX, absY);

  if (dragAxis.value === 'none' && (absX >= CLICK_DRAG_TOLERANCE || absY >= CLICK_DRAG_TOLERANCE)) {
    dragAxis.value = absX > absY ? 'x' : 'y';
  }

  if (dragAxis.value === 'x') {
    pullOffset.value = 0;
    rightOffset.value = clampRight(startRight.value - deltaX);
    return;
  }

  const positiveY = Math.max(0, deltaY);
  const damped =
    positiveY <= MAX_DRAG_DISTANCE
      ? positiveY
      : MAX_DRAG_DISTANCE + (positiveY - MAX_DRAG_DISTANCE) * 0.2;
  pullOffset.value = Math.min(MAX_DRAG_DISTANCE + 16, Math.round(damped));
};

const finishPointer = (event: PointerEvent, cancelled: boolean) => {
  if (!isPulling.value || activePointerId.value !== event.pointerId) return;
  if (
    event.currentTarget instanceof HTMLElement &&
    event.currentTarget.hasPointerCapture(event.pointerId)
  ) {
    event.currentTarget.releasePointerCapture(event.pointerId);
  }
  const axis = dragAxis.value;
  const pulledEnough = !cancelled && axis !== 'x' && pullOffset.value >= TOGGLE_TRIGGER_DISTANCE;
  const wasClick = !cancelled && maxDelta.value < CLICK_DRAG_TOLERANCE;
  isPulling.value = false;
  dragAxis.value = 'none';
  activePointerId.value = null;

  if (axis === 'x') {
    if (!cancelled && rightOffset.value !== null) {
      persistRightRatio(rightOffset.value);
    }
    rightOffset.value = null;
    return;
  }
  if (pulledEnough) {
    pullOffset.value = 0;
    toggleSeasonalTheme();
    return;
  }
  if (wasClick) {
    triggerBounceToggle();
    return;
  }
  pullOffset.value = 0;
};

const onKeyDown = (event: KeyboardEvent) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  triggerBounceToggle();
};

onBeforeUnmount(() => {
  clearBounceTimer();
});
</script>

<template>
  <div
    ref="switchElement"
    class="theme-pull-switch"
    :class="{
      'theme-pull-switch--pulling': isPulling,
      'theme-pull-switch--dragging-x': isDraggingX,
      'theme-pull-switch--off': !isSeasonalActive,
      'theme-pull-switch--hidden': !ornamentVisible,
    }"
    :style="{
      '--pull-offset': `${pullOffset}px`,
      ...(rightOffset !== null ? { right: `${rightOffset}px` } : {}),
    }"
  >
    <div class="theme-pull-bow" aria-hidden="true">
      <svg width="54" height="45" viewBox="0 0 60 50" class="theme-pull-bow-svg">
        <defs>
          <radialGradient id="moelian-bow-red" cx="30%" cy="30%" r="80%">
            <stop offset="0%" stop-color="#ff5252" />
            <stop offset="60%" stop-color="#d32f2f" />
            <stop offset="100%" stop-color="#8c1c1c" />
          </radialGradient>
        </defs>
        <g transform="translate(30, 20)">
          <path d="M-5 0 L-15 25 L-10 28 L0 5 Z" fill="#b71c1c" />
          <path d="M5 0 L15 25 L10 28 L0 5 Z" fill="#b71c1c" />
          <path d="M-5 0 Q-12 15 -12 25 L-5 10 Z" fill="#ef5350" opacity="0.8" />
          <path d="M5 0 Q12 15 12 25 L5 10 Z" fill="#ef5350" opacity="0.8" />
        </g>
        <path
          d="M30 22 C 15 22, 5 5, 30 20 Z"
          fill="url(#moelian-bow-red)"
          stroke="#7f1d1d"
          stroke-width="0.5"
        />
        <path
          d="M30 22 C 45 22, 55 5, 30 20 Z"
          fill="url(#moelian-bow-red)"
          stroke="#7f1d1d"
          stroke-width="0.5"
        />
        <path
          d="M30 21 C 20 22, 10 15, 30 19"
          fill="none"
          stroke="rgba(0,0,0,0.1)"
          stroke-width="2"
        />
        <path
          d="M30 21 C 40 22, 50 15, 30 19"
          fill="none"
          stroke="rgba(0,0,0,0.1)"
          stroke-width="2"
        />
        <circle cx="30" cy="21" r="5" fill="#ffd700" stroke="#b8860b" stroke-width="1" />
        <circle cx="30" cy="21" r="3" fill="none" stroke="#fff" stroke-width="1" opacity="0.4" />
      </svg>
    </div>

    <div class="theme-pull-cord" aria-hidden="true" />

    <button
      type="button"
      class="theme-pull-ball"
      :aria-label
      :aria-pressed="isSeasonalActive"
      @mouseenter="isHovered = true"
      @mouseleave="isHovered = false"
      @focus="isHovered = true"
      @blur="isHovered = false"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="finishPointer($event, false)"
      @pointercancel="finishPointer($event, true)"
      @keydown="onKeyDown"
    >
      <svg class="theme-pull-ball-svg" viewBox="0 0 100 110" aria-hidden="true">
        <defs>
          <radialGradient id="moelian-ornament-red" cx="35%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#ff8a80" />
            <stop offset="40%" stop-color="#ef5350" />
            <stop offset="100%" stop-color="#c62828" />
          </radialGradient>
          <radialGradient id="moelian-ornament-silver" cx="35%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#f5f5f5" />
            <stop offset="40%" stop-color="#e0e0e0" />
            <stop offset="100%" stop-color="#616161" />
          </radialGradient>
          <linearGradient id="moelian-cap-gold" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#daa520" />
            <stop offset="50%" stop-color="#ffd700" />
            <stop offset="100%" stop-color="#b8860b" />
          </linearGradient>
        </defs>

        <path d="M50 0 L50 12" stroke="#eab308" stroke-width="2" />
        <rect
          x="42"
          y="10"
          width="16"
          height="10"
          rx="2"
          fill="url(#moelian-cap-gold)"
          stroke="#b8860b"
          stroke-width="0.5"
        />
        <path d="M42 14 H58 M42 17 H58" stroke="#856404" stroke-width="0.5" opacity="0.6" />
        <circle cx="50" cy="6" r="4" fill="none" stroke="#ffd700" stroke-width="2" />

        <g>
          <circle class="theme-pull-sphere" cx="50" cy="60" r="38" stroke-width="0.5" />
          <circle cx="50" cy="60" r="38" fill="#000" fill-opacity="0.1" />

          <g class="theme-pull-pattern" fill="none" stroke="#ffd700" stroke-width="1.2">
            <path d="M50 35 L50 85 M25 60 L75 60" stroke-width="0.5" opacity="0.3" />
            <g transform="translate(50, 60) scale(0.9)">
              <path d="M0 -12 V12 M-10 -6 L10 6 M-10 6 L10 -6" stroke-width="1.5" />
            </g>
            <circle cx="35" cy="45" r="1.5" fill="#fff" stroke="none" opacity="0.6" />
            <circle cx="65" cy="45" r="1.5" fill="#fff" stroke="none" opacity="0.6" />
            <circle cx="50" cy="80" r="1.5" fill="#fff" stroke="none" opacity="0.6" />
          </g>

          <g class="theme-pull-off-icon" opacity="0.55">
            <text
              x="50"
              y="70"
              font-size="30"
              text-anchor="middle"
              fill="#757575"
              font-family="sans-serif"
            >
              ❄
            </text>
          </g>

          <ellipse
            cx="35"
            cy="45"
            rx="10"
            ry="6"
            transform="rotate(-45 35 45)"
            fill="#fff"
            opacity="0.4"
          />
          <circle cx="32" cy="40" r="2" fill="#fff" opacity="0.9" />
        </g>
      </svg>

      <Transition name="theme-pull-hint">
        <span v-if="showHint" class="theme-pull-hint" aria-hidden="true">
          <span class="theme-pull-hint-pill">{{ hintLabel }}</span>
        </span>
      </Transition>
    </button>
  </div>
</template>

<style scoped>
.theme-pull-switch {
  --pull-switch-width: 92px;
  --string-height: 76px;
  --ornament-size: 66px;
  --hidden-offset: -86px;
  position: fixed;
  top: 0;
  right: 16px;
  z-index: 1010;
  display: flex;
  justify-content: center;
  width: var(--pull-switch-width);
  pointer-events: none;
  transition:
    opacity 280ms ease,
    transform 280ms cubic-bezier(0.22, 1, 0.36, 1);
}
.theme-pull-switch--dragging-x {
  transition: none;
}
.theme-pull-switch--hidden {
  transform: translate3d(0, var(--hidden-offset), 0);
}
.theme-pull-switch--off,
:global(html[data-site-theme='default'] .theme-pull-switch) {
  opacity: 0.52;
}
.theme-pull-switch--off:hover,
.theme-pull-switch--pulling,
:global(html[data-site-theme='default'] .theme-pull-switch:hover),
:global(html[data-site-theme='default'] .theme-pull-switch.theme-pull-switch--pulling) {
  opacity: 1;
}
.theme-pull-bow {
  position: absolute;
  top: 34px;
  left: 50%;
  z-index: 3;
  transform: translate(-50%, -15%);
  pointer-events: none;
  filter: drop-shadow(0 2px 4px rgb(0 0 0 / 18%));
}
.theme-pull-bow-svg {
  overflow: visible;
}
.theme-pull-cord {
  position: absolute;
  top: 0;
  left: 50%;
  z-index: 2;
  width: 2px;
  height: calc(var(--string-height) + var(--pull-offset, 0px));
  transform: translateX(-50%);
  background: linear-gradient(180deg, #a16207, #eab308, #facc15);
  pointer-events: none;
  transition: height 420ms cubic-bezier(0.34, 1.56, 0.64, 1);
}
.theme-pull-switch--pulling .theme-pull-cord {
  transition: none;
}
.theme-pull-ball {
  position: absolute;
  top: var(--string-height);
  width: var(--ornament-size);
  height: var(--ornament-size);
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  cursor: grab;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transform: translate3d(0, var(--pull-offset, 0px), 0);
  transition: transform 420ms cubic-bezier(0.34, 1.56, 0.64, 1);
}
.theme-pull-switch--pulling .theme-pull-ball {
  cursor: grabbing;
  transition: none;
}
.theme-pull-ball:hover {
  transform: translate3d(0, var(--pull-offset, 0px), 0) scale(1.05);
}
.theme-pull-ball:active {
  transform: translate3d(0, var(--pull-offset, 0px), 0) scale(0.97);
}
.theme-pull-ball:focus-visible {
  outline: 3px solid rgb(250 204 21 / 65%);
  outline-offset: 2px;
}
.theme-pull-ball-svg {
  display: block;
  width: 100%;
  height: 100%;
  margin-top: -6px;
  overflow: visible;
  filter: drop-shadow(0 8px 14px rgb(0 0 0 / 22%));
}
.theme-pull-sphere {
  fill: url(#moelian-ornament-red);
  stroke: #b71c1c;
}
.theme-pull-pattern {
  opacity: 0.85;
  transform: scale(1);
  transform-box: fill-box;
  transform-origin: center;
  transition:
    opacity 280ms ease,
    transform 280ms ease;
}
.theme-pull-off-icon {
  display: none;
}
:global(html[data-site-theme='default'] .theme-pull-sphere) {
  fill: url(#moelian-ornament-silver);
  stroke: #757575;
}
:global(html[data-site-theme='default'] .theme-pull-pattern) {
  opacity: 0;
  transform: scale(0.95);
}
:global(html[data-site-theme='default'] .theme-pull-off-icon) {
  display: block;
}
.theme-pull-hint {
  position: absolute;
  top: 100%;
  left: 50%;
  margin-top: 6px;
  transform: translateX(-50%);
  pointer-events: none;
}
.theme-pull-hint-pill {
  display: inline-block;
  padding: 3px 10px;
  border: 1px solid rgb(255 255 255 / 12%);
  border-radius: 999px;
  background: rgb(69 10 10 / 90%);
  color: #fff;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  box-shadow: 0 4px 10px rgb(0 0 0 / 22%);
}
.theme-pull-hint-enter-active,
.theme-pull-hint-leave-active {
  transition:
    opacity 180ms ease,
    transform 180ms ease;
}
.theme-pull-hint-enter-from,
.theme-pull-hint-leave-to {
  opacity: 0;
  transform: translate(-50%, -6px);
}
@media (max-width: 760px) {
  .theme-pull-switch {
    --pull-switch-width: 72px;
    --string-height: 46px;
    --ornament-size: 52px;
    --hidden-offset: -54px;
    right: 46px;
  }
  .theme-pull-bow {
    top: 18px;
  }
  .theme-pull-bow-svg {
    width: 44px;
    height: 36px;
  }
}
:global(html[data-pull-switch-positioned='1'] .theme-pull-switch) {
  right: calc(
    8px + max(0px, 100% - var(--pull-switch-width) - 16px) * var(--moelian-pull-switch-x-ratio, 0)
  );
}
@media (prefers-reduced-motion: reduce) {
  .theme-pull-switch,
  .theme-pull-cord,
  .theme-pull-ball,
  .theme-pull-pattern,
  .theme-pull-hint-enter-active,
  .theme-pull-hint-leave-active {
    transition: none;
  }
}
</style>

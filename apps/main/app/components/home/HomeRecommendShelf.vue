<script setup lang="ts">
import type { PublicWorkSummary } from '@moelian/contracts/public';
import type { RecommendationContentFilter } from '~/composables/useRecommendationFeed';

const FILTER_OPTIONS: ReadonlyArray<{ value: RecommendationContentFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'manga', label: '漫画' },
  { value: 'novel', label: '小说' },
];

const { isMobile } = useDevice();
const shelfContainer = useTemplateRef<HTMLElement>('shelfContainer');
const shelfBody = useTemplateRef<HTMLElement>('shelfBody');

const {
  activeFilter,
  items,
  loading,
  refreshing,
  hasLoadedOnce,
  errorMessage,
  dismissingIds,
  revision,
  hasMore,
  selectFilter,
  shuffleBatch,
  retry,
  loadMore,
  dismissWork,
} = useRecommendationFeed();

const PULL_REFRESH_THRESHOLD = 56;
const PULL_REFRESH_MAX_DISTANCE = 84;
const LONG_PRESS_DELAY_MS = 420;
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;

const pullDistance = ref(0);
const pullTracking = ref(false);
let pullStartY = 0;

const activeActionWork = ref<Pick<PublicWorkSummary, 'id' | 'title'> | null>(null);
const desktopMenuTarget = ref<HTMLElement | [number, number] | undefined>(undefined);
const desktopMenuOpen = ref(false);
const mobileSheetOpen = ref(false);
const sheetHeadingId = useId();

let longPressTimer: ReturnType<typeof setTimeout> | undefined;
let longPressStartX = 0;
let longPressStartY = 0;
let suppressNextClickTimer: ReturnType<typeof setTimeout> | undefined;
let suppressNextClick = false;

const workByIdMap = computed(() => {
  const map = new Map<number, Pick<PublicWorkSummary, 'id' | 'title'>>();
  for (const entry of items.value) {
    map.set(entry.work.id, { id: entry.work.id, title: entry.work.title });
  }
  return map;
});

const clearLongPress = () => {
  if (longPressTimer !== undefined) {
    clearTimeout(longPressTimer);
    longPressTimer = undefined;
  }
};

const clearClickSuppression = () => {
  if (suppressNextClickTimer !== undefined) {
    clearTimeout(suppressNextClickTimer);
    suppressNextClickTimer = undefined;
  }
  suppressNextClick = false;
};

const closeActionMenus = () => {
  desktopMenuOpen.value = false;
  mobileSheetOpen.value = false;
};

watch(isMobile, () => {
  clearLongPress();
  closeActionMenus();
});

const resolveWorkFromTarget = (
  target: EventTarget | null,
): Pick<PublicWorkSummary, 'id' | 'title'> | null => {
  if (!(target instanceof HTMLElement)) return null;
  const col = target.closest<HTMLElement>('[data-work-id]');
  if (!col) return null;
  const rawId = Number(col.dataset.workId);
  if (!Number.isInteger(rawId) || rawId <= 0) return null;
  return workByIdMap.value.get(rawId) ?? null;
};

const openDesktopActionMenu = (
  work: Pick<PublicWorkSummary, 'id' | 'title'>,
  target: [number, number],
) => {
  if (dismissingIds.value.has(work.id)) return;
  mobileSheetOpen.value = false;
  activeActionWork.value = { id: work.id, title: work.title };
  desktopMenuTarget.value = target;
  desktopMenuOpen.value = true;
};

const handleBookmarkDismissClick = (workId: number) => {
  if (dismissingIds.value.has(workId)) return;
  closeActionMenus();
  void dismissWork(workId);
};

const handleBodyContextMenu = (event: MouseEvent) => {
  const work = resolveWorkFromTarget(event.target);
  if (!work) return;
  event.preventDefault();
  if (isMobile.value) return;
  openDesktopActionMenu(work, [event.clientX, event.clientY]);
};

const handleBodyTouchStart = (event: TouchEvent) => {
  if (!isMobile.value || event.touches.length !== 1) {
    clearLongPress();
    return;
  }
  const work = resolveWorkFromTarget(event.target);
  const touch = event.touches[0];
  if (!work || !touch || dismissingIds.value.has(work.id)) {
    clearLongPress();
    return;
  }

  clearLongPress();
  longPressStartX = touch.clientX;
  longPressStartY = touch.clientY;

  longPressTimer = setTimeout(() => {
    longPressTimer = undefined;
    clearClickSuppression();
    suppressNextClick = true;
    suppressNextClickTimer = setTimeout(() => {
      suppressNextClick = false;
      suppressNextClickTimer = undefined;
    }, 400);
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(12);
    }
    desktopMenuOpen.value = false;
    activeActionWork.value = work;
    mobileSheetOpen.value = true;
  }, LONG_PRESS_DELAY_MS);
};

const handleBodyTouchMove = (event: TouchEvent) => {
  if (longPressTimer === undefined || event.touches.length !== 1) return;
  const touch = event.touches[0];
  if (!touch) return;
  const moved = Math.hypot(touch.clientX - longPressStartX, touch.clientY - longPressStartY);
  if (moved > LONG_PRESS_MOVE_TOLERANCE_PX) {
    clearLongPress();
  }
};

const handleBodyTouchEnd = () => {
  clearLongPress();
};

const handleBodyClickCapture = (event: MouseEvent) => {
  if (!suppressNextClick) return;
  event.preventDefault();
  event.stopPropagation();
  clearClickSuppression();
};

const handleConfirmDismiss = () => {
  const target = activeActionWork.value;
  closeActionMenus();
  if (!target) return;
  void dismissWork(target.id);
};

const pullIndicatorText = computed(() => {
  if (refreshing.value) return '正在刷新推荐…';
  if (pullDistance.value >= PULL_REFRESH_THRESHOLD) return '松开刷新推荐';
  return '下拉刷新推荐';
});

const handleTouchStart = (event: TouchEvent) => {
  if (!isMobile.value || loading.value || refreshing.value || window.scrollY > 0) return;
  const touch = event.touches[0];
  if (!touch) return;
  pullStartY = touch.clientY;
  pullTracking.value = true;
  pullDistance.value = 0;
};

const handleTouchMove = (event: TouchEvent) => {
  if (!pullTracking.value) return;
  if (window.scrollY > 0) {
    pullTracking.value = false;
    pullDistance.value = 0;
    return;
  }
  const touch = event.touches[0];
  if (!touch) return;
  const deltaY = touch.clientY - pullStartY;
  if (deltaY <= 0) {
    pullDistance.value = 0;
    return;
  }
  pullDistance.value = Math.min(PULL_REFRESH_MAX_DISTANCE, Math.round(deltaY * 0.45));
};

const handleTouchEnd = () => {
  if (!pullTracking.value) return;
  const shouldRefresh = pullDistance.value >= PULL_REFRESH_THRESHOLD;
  pullTracking.value = false;
  pullDistance.value = 0;
  if (shouldRefresh) {
    shuffleBatch();
  }
};

onMounted(() => {
  const body = shelfBody.value;
  if (!body) return;
  body.addEventListener('click', handleBodyClickCapture, { capture: true });
  body.addEventListener('contextmenu', handleBodyContextMenu);
});

onBeforeUnmount(() => {
  const body = shelfBody.value;
  if (body) {
    body.removeEventListener('click', handleBodyClickCapture, { capture: true });
    body.removeEventListener('contextmenu', handleBodyContextMenu);
  }
  clearLongPress();
  clearClickSuppression();
});

const works = computed(() => items.value.map((entry) => entry.work));

const trackableCards = computed(() =>
  items.value.map((entry) => ({
    workId: entry.work.id,
    attribution: {
      requestId: entry.requestId,
      recallSource: entry.recallSource,
      position: entry.position,
    },
  })),
);

const { recordCardClick } = useRecommendationAnalytics(shelfContainer, trackableCards);

const showInitialSkeleton = computed(() => loading.value && !hasLoadedOnce.value);
const showRefreshFade = computed(() => refreshing.value && items.value.length > 0);
const activeFilterIndex = computed(() =>
  Math.max(
    0,
    FILTER_OPTIONS.findIndex((option) => option.value === activeFilter.value),
  ),
);

const emptyDescription = computed(() =>
  activeFilter.value === 'all'
    ? '当前推荐池暂时为空，试试重新加载或去分类页逛逛。'
    : '当前类型下暂时没有新的推荐作品，试试切换到全部推荐。',
);

const handleEmptyAction = () => {
  if (activeFilter.value !== 'all') {
    selectFilter('all');
    return;
  }
  retry();
};
</script>

<template>
  <div
    ref="shelfContainer"
    class="recommend-shelf"
    @touchstart.passive="handleTouchStart"
    @touchmove.passive="handleTouchMove"
    @touchend="handleTouchEnd"
    @touchcancel="handleTouchEnd"
  >
    <div class="recommend-shelf__header">
      <div class="recommend-shelf__header-inner">
        <span class="recommend-shelf__spacer" aria-hidden="true" />

        <div class="recommend-shelf__filters" role="group" aria-label="推荐内容类型筛选">
          <span
            class="recommend-shelf__filter-indicator"
            aria-hidden="true"
            :style="{ '--active-index': activeFilterIndex }"
          />
          <button
            v-for="option in FILTER_OPTIONS"
            :key="option.value"
            type="button"
            class="recommend-shelf__filter-btn"
            :class="{ 'recommend-shelf__filter-btn--active': activeFilter === option.value }"
            :aria-pressed="activeFilter === option.value"
            @click="selectFilter(option.value)"
          >
            {{ option.label }}
          </button>
        </div>

        <div class="recommend-shelf__actions">
          <button
            type="button"
            class="recommend-shelf__shuffle-btn"
            :disabled="loading || refreshing"
            aria-label="换一批推荐"
            @click="shuffleBatch"
          >
            <VIcon
              icon="mdi:refresh"
              size="16"
              class="recommend-shelf__shuffle-icon"
              :class="{ 'recommend-shelf__shuffle-icon--spinning': refreshing }"
              aria-hidden="true"
            />
            <span class="recommend-shelf__shuffle-text">换一批</span>
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="pullDistance > 8"
      class="recommend-shelf__ptr"
      :style="{ height: `${pullDistance}px` }"
      role="status"
      aria-live="polite"
    >
      <VIcon
        icon="mdi:refresh"
        size="15"
        class="recommend-shelf__ptr-icon"
        :class="{ 'recommend-shelf__ptr-icon--ready': pullDistance >= PULL_REFRESH_THRESHOLD }"
        aria-hidden="true"
      />
      <span>{{ pullIndicatorText }}</span>
    </div>

    <div
      ref="shelfBody"
      class="recommend-shelf__body"
      @touchstart.passive="handleBodyTouchStart"
      @touchmove.passive="handleBodyTouchMove"
      @touchend.passive="handleBodyTouchEnd"
      @touchcancel.passive="handleBodyTouchEnd"
    >
      <BookshelfDisplay v-if="showInitialSkeleton" :works="[]" loading />

      <div v-else-if="errorMessage && items.length === 0" class="recommend-shelf__state">
        <NetworkErrorState :message="errorMessage" :retrying="loading" @retry="retry" />
      </div>

      <div v-else-if="items.length === 0" class="recommend-shelf__state">
        <EmptyState
          class="moelian-refresh-fade"
          :class="{ 'moelian-refresh-fade--active': refreshing }"
          :aria-busy="refreshing"
          title="暂时没有更多推荐"
          :description="emptyDescription"
          :action-label="activeFilter !== 'all' ? '查看全部推荐' : '重新加载'"
          @action="handleEmptyAction"
        />
      </div>

      <WorkInfiniteScroll
        v-else-if="isMobile && hasMore"
        :revision
        class="moelian-refresh-fade"
        :class="{ 'moelian-refresh-fade--active': showRefreshFade }"
        :aria-busy="showRefreshFade"
        loading-text="正在加载更多推荐…"
        empty-text="今天的推荐先逛到这里啦"
        @load="loadMore"
      >
        <BookshelfDisplay :works @work:click="(work) => recordCardClick(work.id)">
          <template #cardAction="{ work }">
            <button
              type="button"
              class="recommend-bookmark-dismiss"
              :disabled="dismissingIds.has(work.id)"
              :aria-label="`对《${work.title}》不感兴趣`"
              @click.stop.prevent="handleBookmarkDismissClick(work.id)"
            >
              <VIcon
                v-if="dismissingIds.has(work.id)"
                icon="mdi:loading"
                size="14"
                class="recommend-bookmark-dismiss__icon--spin"
                aria-hidden="true"
              />
              <template v-else>
                <VIcon icon="mdi:eye-off" size="14" aria-hidden="true" />
                <span>不感兴趣</span>
              </template>
            </button>
          </template>
        </BookshelfDisplay>
      </WorkInfiniteScroll>

      <div
        v-else
        class="moelian-refresh-fade"
        :class="{ 'moelian-refresh-fade--active': showRefreshFade }"
        :aria-busy="showRefreshFade"
      >
        <BookshelfDisplay :works @work:click="(work) => recordCardClick(work.id)">
          <template #cardAction="{ work }">
            <button
              type="button"
              class="recommend-bookmark-dismiss"
              :disabled="dismissingIds.has(work.id)"
              :aria-label="`对《${work.title}》不感兴趣`"
              @click.stop.prevent="handleBookmarkDismissClick(work.id)"
            >
              <VIcon
                v-if="dismissingIds.has(work.id)"
                icon="mdi:loading"
                size="14"
                class="recommend-bookmark-dismiss__icon--spin"
                aria-hidden="true"
              />
              <template v-else>
                <VIcon icon="mdi:eye-off" size="14" aria-hidden="true" />
                <span>不感兴趣</span>
              </template>
            </button>
          </template>
        </BookshelfDisplay>
      </div>
    </div>

    <VMenu
      v-if="desktopMenuTarget"
      v-model="desktopMenuOpen"
      :target="desktopMenuTarget"
      location="bottom center"
      :offset="6"
      scroll-strategy="close"
      :open-on-click="false"
      content-class="recommend-action-menu-content"
    >
      <div class="recommend-action-menu" role="menu">
        <button
          type="button"
          class="recommend-action-menu__item"
          role="menuitem"
          @click="handleConfirmDismiss"
        >
          <VIcon icon="mdi:eye-off" size="15" aria-hidden="true" />
          <span>不感兴趣</span>
        </button>
      </div>
    </VMenu>

    <VBottomSheet
      v-model="mobileSheetOpen"
      :aria-labelledby="sheetHeadingId"
      content-class="recommend-action-sheet-content"
    >
      <section class="recommend-action-sheet">
        <div class="recommend-action-sheet__handle-bar" aria-hidden="true">
          <span class="recommend-action-sheet__handle" />
        </div>

        <p v-if="activeActionWork" :id="sheetHeadingId" class="recommend-action-sheet__title">
          《{{ activeActionWork.title }}》
        </p>

        <div class="recommend-action-sheet__group" role="menu">
          <button
            type="button"
            class="recommend-action-sheet__item"
            role="menuitem"
            @click="handleConfirmDismiss"
          >
            <VIcon
              icon="mdi:eye-off"
              size="20"
              class="recommend-action-sheet__icon"
              aria-hidden="true"
            />
            <span class="recommend-action-sheet__label">不感兴趣</span>
          </button>
        </div>
      </section>
    </VBottomSheet>
  </div>
</template>

<style scoped>
.recommend-shelf {
  --wood:
    repeating-linear-gradient(
      1deg,
      transparent 0 3px,
      rgb(142 104 56 / 5.5%) 4px 5px,
      transparent 6px 11px
    ),
    linear-gradient(95deg, #eedec0, #f6e9cc 35%, #e9d8b7 75%, #f3e5c6);
  width: 100%;
  background: #d3bbae;
}

.recommend-shelf__header {
  position: relative;
  z-index: 3;
  background: var(--wood);
  border-bottom: 2px solid #dfd0b6;
  box-shadow: 0 4px 12px rgb(89 59 39 / 10%);
}

.recommend-shelf__header-inner {
  width: 100%;
  max-width: 1200px;
  margin-inline: auto;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 8px 24px;
}

.recommend-shelf__spacer {
  min-width: 0;
}

.recommend-shelf__ptr {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  overflow: hidden;
  background: #f5ece1;
  color: #765b46;
  font-size: 12px;
  font-weight: 500;
}

.recommend-shelf__ptr-icon {
  transition: transform 150ms ease;
}

.recommend-shelf__ptr-icon--ready {
  transform: rotate(180deg);
}

.recommend-shelf__filters {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, 64px);
  padding: 3px;
  border-radius: 9999px;
  background: rgb(118 91 70 / 13%);
  box-shadow: inset 0 1px 2px rgb(90 64 46 / 12%);
}

.recommend-shelf__filter-indicator {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 3px;
  width: 64px;
  border-radius: 9999px;
  background: #fffdf8;
  box-shadow: 0 1px 4px rgb(90 64 46 / 14%);
  transform: translateX(calc(var(--active-index, 0) * 100%));
  transition: transform 220ms cubic-bezier(0.23, 1, 0.32, 1);
  pointer-events: none;
}

.recommend-shelf__filter-btn {
  position: relative;
  z-index: 1;
  height: 28px;
  border: 0;
  border-radius: 9999px;
  background: transparent;
  color: #6f5542;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: color 160ms ease;
}

.recommend-shelf__filter-btn:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}

.recommend-shelf__filter-btn--active {
  color: #4a372f;
  font-weight: 600;
}

.recommend-shelf__actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
}

.recommend-shelf__shuffle-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid rgb(139 112 90 / 28%);
  border-radius: 9999px;
  background: rgb(255 253 248 / 78%);
  color: #5a463d;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.recommend-shelf__shuffle-btn:hover:not(:disabled) {
  background: #fffdf8;
  border-color: #c68d85;
  color: #996866;
}

.recommend-shelf__shuffle-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.recommend-shelf__shuffle-btn:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}

.recommend-shelf__shuffle-icon--spinning,
.recommend-bookmark-dismiss__icon--spin {
  animation: recommend-spin 800ms linear infinite;
}

.recommend-shelf__body {
  min-width: 0;
}

.recommend-shelf__body :deep(.bookshelf) {
  padding-top: 0 !important;
  padding-bottom: 72px !important;
}

.recommend-shelf__body :deep(.bookshelf::before) {
  display: none;
}

.recommend-shelf__body :deep(.my-card) {
  position: relative;
}

.recommend-shelf__state {
  min-height: 360px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  background: #f9f5ee;
}

/* PC 端：贴在右侧竖排纸质书签底端（木板正上方），平时完全隐形，hover 时淡出带图标的清晰胶囊按钮直接点选不感兴趣。 */
.recommend-bookmark-dismiss {
  position: absolute;
  left: calc(100% + 4px);
  bottom: 6px;
  z-index: 6;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px;
  border: 1px solid #d5bfaa;
  border-radius: 9999px;
  background: #fffdf8;
  color: #5c4336;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  box-shadow: 0 4px 12px rgb(74 55 47 / 18%);
  cursor: pointer;
  opacity: 0;
  transform: translateY(4px);
  pointer-events: none;
  transition:
    opacity 160ms ease,
    transform 160ms cubic-bezier(0.23, 1, 0.32, 1),
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease,
    box-shadow 140ms ease;
}

.recommend-shelf__body :deep(.book-col:hover) .recommend-bookmark-dismiss,
.recommend-shelf__body :deep(.book-col:focus-within) .recommend-bookmark-dismiss,
.recommend-bookmark-dismiss:focus-visible,
.recommend-bookmark-dismiss:disabled {
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}

.recommend-bookmark-dismiss:hover:not(:disabled) {
  background: #fdf0ee;
  border-color: #c68d85;
  color: #a8484f;
  box-shadow: 0 6px 14px rgb(168 72 79 / 18%);
  transform: translateY(-1px);
}

.recommend-bookmark-dismiss:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}

:global(.v-overlay__content.recommend-action-menu-content) {
  border-radius: 12px;
  box-shadow: 0 10px 28px rgb(74 55 47 / 16%);
}

.recommend-action-menu {
  min-width: 128px;
  padding: 5px;
  border: 1px solid #eadcc9;
  border-radius: 12px;
  background: #fffdf8;
}

.recommend-action-menu__item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 36px;
  padding: 0 14px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #4a372f;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.recommend-action-menu__item:hover {
  background: #f5ece1;
  color: #3a2b24;
}

.recommend-action-menu__item:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 1px;
}

:global(
  .v-bottom-sheet > .v-bottom-sheet__content.v-overlay__content.recommend-action-sheet-content
) {
  width: 100%;
  max-width: 100%;
  margin: 0;
  border-radius: 20px 20px 0 0;
  overflow: hidden;
}

.recommend-action-sheet {
  width: 100%;
  padding: 10px 16px calc(22px + env(safe-area-inset-bottom, 0px));
  background: #f5ede2;
  border-top: 1px solid #e7d8c7;
  border-radius: 20px 20px 0 0;
}

.recommend-action-sheet__handle-bar {
  display: flex;
  justify-content: center;
  padding-bottom: 10px;
}

.recommend-action-sheet__handle {
  width: 36px;
  height: 4px;
  border-radius: 9999px;
  background: #d5c3af;
}

.recommend-action-sheet__title {
  margin: 0 4px 10px;
  color: #8c7461;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recommend-action-sheet__group {
  border: 1px solid #eadcc9;
  border-radius: 14px;
  background: #fffdf8;
  overflow: hidden;
}

.recommend-action-sheet__item {
  width: 100%;
  min-height: 52px;
  padding: 0 16px;
  border: 0;
  background: transparent;
  color: #4a372f;
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 15px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.recommend-action-sheet__item:active {
  background: #f4ebe0;
}

.recommend-action-sheet__icon {
  color: #765b46;
  flex-shrink: 0;
}

.recommend-action-sheet__label {
  min-width: 0;
  flex: 1;
}

@media (max-width: 760px) {
  .recommend-shelf__header-inner {
    display: flex;
    justify-content: center;
    min-height: 46px;
    padding: 6px 12px;
  }

  .recommend-shelf__spacer,
  .recommend-shelf__actions {
    display: none;
  }

  .recommend-shelf__filters {
    grid-template-columns: repeat(3, 58px);
  }

  .recommend-shelf__filter-indicator {
    width: 58px;
  }

  .recommend-shelf__body :deep(.bookshelf) {
    padding-bottom: 24px !important;
  }

  /* 移动端采用长按书本弹出抽屉，书架与封面保持零多余角标，并屏蔽系统默认长按菜单。 */
  .recommend-bookmark-dismiss {
    display: none;
  }

  .recommend-shelf__body :deep(.book-col) {
    -webkit-touch-callout: none;
    user-select: none;
    transition: transform 160ms ease;
  }

  .recommend-shelf__body :deep(.book-col:active) {
    transform: scale(0.975);
  }
}

@keyframes recommend-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .recommend-shelf__filter-indicator,
  .recommend-shelf__filter-btn,
  .recommend-shelf__shuffle-btn,
  .recommend-shelf__ptr-icon,
  .recommend-bookmark-dismiss,
  .recommend-action-menu__item,
  .recommend-action-sheet__item,
  .recommend-shelf__body :deep(.book-col) {
    transition: none;
  }

  .recommend-shelf__shuffle-icon--spinning,
  .recommend-bookmark-dismiss__icon--spin {
    animation: none;
  }
}
</style>

<script setup lang="ts">
import type { RecommendationContentFilter } from '~/composables/useRecommendationFeed';

const FILTER_OPTIONS: ReadonlyArray<{ value: RecommendationContentFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'manga', label: '漫画' },
  { value: 'novel', label: '小说' },
];

const { isMobile } = useDevice();
const { tooltipListeners } = useGlobalTooltip();
const shelfContainer = useTemplateRef<HTMLElement>('shelfContainer');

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
const pullDistance = ref(0);
const pullTracking = ref(false);
let pullStartY = 0;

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

    <div class="recommend-shelf__body">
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
              class="recommend-card-dismiss"
              :disabled="dismissingIds.has(work.id)"
              :aria-label="`对《${work.title}》不感兴趣`"
              v-on="tooltipListeners('不感兴趣', { location: 'top' })"
              @click.stop="dismissWork(work.id)"
            >
              <VIcon
                :icon="dismissingIds.has(work.id) ? 'mdi:loading' : 'mdi:close'"
                size="14"
                :class="{ 'recommend-card-dismiss__icon--spin': dismissingIds.has(work.id) }"
                aria-hidden="true"
              />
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
              class="recommend-card-dismiss"
              :disabled="dismissingIds.has(work.id)"
              :aria-label="`对《${work.title}》不感兴趣`"
              v-on="tooltipListeners('不感兴趣', { location: 'top' })"
              @click.stop="dismissWork(work.id)"
            >
              <VIcon
                :icon="dismissingIds.has(work.id) ? 'mdi:loading' : 'mdi:close'"
                size="14"
                :class="{ 'recommend-card-dismiss__icon--spin': dismissingIds.has(work.id) }"
                aria-hidden="true"
              />
            </button>
          </template>
        </BookshelfDisplay>
      </div>
    </div>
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
.recommend-card-dismiss__icon--spin {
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

.recommend-card-dismiss {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 6;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid rgb(255 250 241 / 38%);
  border-radius: 9999px;
  background: rgb(58 43 34 / 64%);
  color: #fffaf1;
  backdrop-filter: blur(4px);
  cursor: pointer;
  opacity: 0;
  transition:
    opacity 150ms ease,
    background-color 150ms ease,
    transform 150ms ease;
}

.recommend-shelf__body :deep(.book-col:hover) .recommend-card-dismiss,
.recommend-shelf__body :deep(.book-col:focus-within) .recommend-card-dismiss,
.recommend-card-dismiss:focus-visible,
.recommend-card-dismiss:disabled {
  opacity: 1;
}

.recommend-card-dismiss:hover:not(:disabled) {
  background: rgb(177 77 77 / 90%);
  transform: scale(1.06);
}

.recommend-card-dismiss:focus-visible {
  outline: 2px solid #fffaf1;
  outline-offset: 2px;
}

@media (hover: none) {
  .recommend-card-dismiss {
    opacity: 0.92;
  }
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

  .recommend-card-dismiss {
    top: 6px;
    right: 6px;
    width: 24px;
    height: 24px;
    opacity: 0.9;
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
  .recommend-card-dismiss {
    transition: none;
  }

  .recommend-shelf__shuffle-icon--spinning,
  .recommend-card-dismiss__icon--spin {
    animation: none;
  }
}
</style>

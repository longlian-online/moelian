<script setup lang="ts">
import { ContentType } from '@moelian/contracts/common';
import type { PublicWorkTimelineDay, PublicWorkTimelineItem } from '@moelian/contracts/public';
import {
  filterVisibleTimelineDays,
  formatTimelineChapterBadge,
  formatTimelineDayLabel,
  formatTimelineMobileChapterText,
  formatTimelineShortDate,
  formatTimelineTime,
  isTimelineItemJustUpdated,
  resolveTimelineChapterSubtitle,
  TIMELINE_DAYS_COUNT,
} from '~/lib/home/timeline';
import type { HomeContentScope } from '~/utils/homeSections';

const props = defineProps<{
  contentScope: HomeContentScope;
}>();

const SKELETON_DAY_COUNT = TIMELINE_DAYS_COUNT;
const SKELETON_CARD_COUNT = 4;

const publicApi = usePublicApi();
const tip = useTip();
const { resolveCoverSrc, handleCoverError } = useWorkCoverFallback();

const days = ref<Array<PublicWorkTimelineDay>>([]);
const selectedDate = ref<string>('');
const daySwitchSeq = ref(0);
const loading = ref(true);
const errorMessage = ref<string | null>(null);
const nowTimestamp = ref(Date.now());

let activeController: AbortController | null = null;
let loadSeq = 0;

const visibleDays = computed(() => filterVisibleTimelineDays(days.value));

const activeEntry = computed(
  () =>
    visibleDays.value.find((entry) => entry.day.date === selectedDate.value) ??
    visibleDays.value[0] ??
    null,
);

const activeDay = computed<PublicWorkTimelineDay | null>(() => activeEntry.value?.day ?? null);
const activeCount = computed(() => activeDay.value?.count ?? 0);
const activeItems = computed(() => activeDay.value?.items ?? []);
const emptyTimelineText = computed(() =>
  props.contentScope === 'all'
    ? '近 7 日暂无作品更新，稍后再来看看吧。'
    : '近 7 日暂无该分类作品更新，试试切回全部看看吧。',
);

const isJustUpdated = (item: PublicWorkTimelineItem): boolean =>
  isTimelineItemJustUpdated(
    item.updatedAt,
    activeEntry.value?.originalIndex ?? -1,
    nowTimestamp.value,
  );

const selectDay = (date: string) => {
  if (selectedDate.value === date) return;
  selectedDate.value = date;
  daySwitchSeq.value += 1;
};

const loadTimeline = async () => {
  const seq = ++loadSeq;
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;

  loading.value = true;
  errorMessage.value = null;

  try {
    const contentType = resolveHomeContentType(props.contentScope);
    const result = await publicApi.works.timeline(
      {
        query: {
          days: TIMELINE_DAYS_COUNT,
          ...(contentType ? { contentType } : {}),
        },
      },
      { signal: controller.signal },
    );
    if (seq !== loadSeq || controller.signal.aborted) return;

    nowTimestamp.value = Date.now();
    days.value = result.days;
    const nextVisible = filterVisibleTimelineDays(result.days);
    const stillValid = nextVisible.some((entry) => entry.day.date === selectedDate.value);
    if (!stillValid) {
      selectedDate.value = nextVisible[0]?.day.date ?? '';
    }
  } catch {
    if (seq !== loadSeq || controller.signal.aborted) return;
    const message = '更新时间线加载失败，请稍后重试';
    if (days.value.length > 0) {
      tip.error(message);
    } else {
      errorMessage.value = message;
    }
  } finally {
    if (seq === loadSeq) {
      loading.value = false;
    }
  }
};

watch(
  () => props.contentScope,
  () => {
    void loadTimeline();
  },
);

onMounted(() => {
  void loadTimeline();
});

onBeforeUnmount(() => {
  loadSeq++;
  activeController?.abort();
  activeController = null;
});
</script>

<template>
  <div class="timeline-section">
    <div class="timeline-card home-paper-card">
      <div class="timeline-header">
        <div class="timeline-header__title-group">
          <span class="timeline-header__accent" aria-hidden="true" />
          <h2 class="timeline-header__title">更新时间线</h2>
          <span class="timeline-count-badge timeline-count-badge--desktop">
            {{ loading ? '加载中' : `${activeCount} 部更新` }}
          </span>
        </div>

        <span class="timeline-count-badge timeline-count-badge--mobile">
          {{ loading ? '加载中' : `${activeCount} 部更新` }}
        </span>

        <div
          v-if="loading && days.length === 0"
          class="timeline-day-bar timeline-day-bar--desktop"
          aria-hidden="true"
        >
          <span
            v-for="n in SKELETON_DAY_COUNT"
            :key="n"
            class="timeline-day-skeleton moelian-skeleton"
          />
        </div>

        <div
          v-else-if="visibleDays.length > 0"
          class="timeline-day-bar timeline-day-bar--desktop"
          role="tablist"
          aria-label="近七日更新日期选择"
        >
          <button
            v-for="entry in visibleDays"
            :key="entry.day.date"
            type="button"
            role="tab"
            class="timeline-day-btn"
            :class="{ 'timeline-day-btn--active': entry.day.date === activeDay?.date }"
            :aria-selected="entry.day.date === activeDay?.date"
            @click="selectDay(entry.day.date)"
          >
            <span class="timeline-day-btn__label">{{
              formatTimelineDayLabel(entry.day.date, entry.originalIndex)
            }}</span>
            <span class="timeline-day-btn__date">{{
              formatTimelineShortDate(entry.day.date)
            }}</span>
          </button>
        </div>
      </div>

      <div
        v-if="loading && days.length === 0"
        class="timeline-day-bar timeline-day-bar--mobile"
        aria-hidden="true"
      >
        <span
          v-for="n in SKELETON_DAY_COUNT"
          :key="n"
          class="timeline-day-skeleton timeline-day-skeleton--mobile moelian-skeleton"
        />
      </div>

      <div
        v-else-if="visibleDays.length > 0"
        class="timeline-day-bar timeline-day-bar--mobile"
        role="tablist"
        aria-label="近七日更新日期选择"
      >
        <button
          v-for="entry in visibleDays"
          :key="entry.day.date"
          type="button"
          role="tab"
          class="timeline-day-btn timeline-day-btn--stacked"
          :class="{ 'timeline-day-btn--active': entry.day.date === activeDay?.date }"
          :aria-selected="entry.day.date === activeDay?.date"
          @click="selectDay(entry.day.date)"
        >
          <span class="timeline-day-btn__label">{{
            formatTimelineDayLabel(entry.day.date, entry.originalIndex)
          }}</span>
          <span class="timeline-day-btn__date">{{ formatTimelineShortDate(entry.day.date) }}</span>
        </button>
      </div>

      <div
        v-if="loading && days.length === 0"
        class="timeline-list-body"
        role="status"
        aria-busy="true"
        aria-label="正在加载近七日更新时间线"
      >
        <div class="timeline-mobile-rail" aria-hidden="true" />
        <div class="timeline-items-grid">
          <div v-for="n in SKELETON_CARD_COUNT" :key="n" class="timeline-item-wrap">
            <span class="timeline-mobile-dot" aria-hidden="true" />
            <div class="timeline-item timeline-item--skeleton">
              <div class="timeline-cover moelian-skeleton" aria-hidden="true" />
              <div class="timeline-item__info" aria-hidden="true">
                <div class="timeline-skeleton-row">
                  <span class="timeline-skeleton-title moelian-skeleton" />
                  <span class="timeline-skeleton-time moelian-skeleton" />
                </div>
                <span class="timeline-skeleton-chapter moelian-skeleton" />
                <span class="timeline-skeleton-tag moelian-skeleton" />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="errorMessage && days.length === 0" class="timeline-state">
        <NetworkErrorState
          :message="errorMessage"
          :retrying="loading"
          hide-home
          @retry="loadTimeline"
        />
      </div>

      <div
        v-else-if="visibleDays.length === 0"
        :key="`empty-${props.contentScope}`"
        class="timeline-empty moelian-refresh-fade"
        :class="{ 'moelian-refresh-fade--active': loading }"
        :aria-busy="loading"
        role="status"
      >
        <p class="timeline-empty__text">{{ emptyTimelineText }}</p>
      </div>

      <div
        v-else
        :key="`list-${activeDay?.date ?? daySwitchSeq}`"
        class="timeline-list-body moelian-refresh-fade"
        :class="{ 'timeline-day-swap': daySwitchSeq > 0, 'moelian-refresh-fade--active': loading }"
        :aria-busy="loading"
      >
        <div class="timeline-mobile-rail" aria-hidden="true" />
        <div class="timeline-items-grid">
          <div
            v-for="item in activeItems"
            :key="`${activeDay?.date}-${item.work.id}`"
            class="timeline-item-wrap"
          >
            <span
              class="timeline-mobile-dot"
              :class="{ 'timeline-mobile-dot--recent': isJustUpdated(item) }"
              aria-hidden="true"
            />
            <NuxtLink
              :to="resolveWorkDetailPath(item.work)"
              class="timeline-item"
              :class="{ 'timeline-item--recent': isJustUpdated(item) }"
            >
              <div class="timeline-cover">
                <img
                  :src="resolveCoverSrc(item.work.id, item.work.coverUrl)"
                  :alt="`${item.work.title} 封面`"
                  class="timeline-cover__img"
                  loading="lazy"
                  decoding="async"
                  draggable="false"
                  @error="handleCoverError(item.work.id)"
                />
              </div>

              <div class="timeline-item__info">
                <div class="timeline-item__top">
                  <span class="timeline-item__title">{{ item.work.title }}</span>
                  <span class="timeline-item__time">{{ formatTimelineTime(item.updatedAt) }}</span>
                </div>

                <div class="timeline-item__chapter-desktop">
                  <span class="timeline-item__chapter-pill">
                    {{
                      formatTimelineChapterBadge(item.work.contentType, item.latestChapterSortOrder)
                    }}
                  </span>
                  <span
                    v-if="
                      resolveTimelineChapterSubtitle(
                        item.work.contentType,
                        item.latestChapterSortOrder,
                        item.latestChapterTitle,
                      )
                    "
                    class="timeline-item__chapter-subtitle"
                  >
                    {{
                      resolveTimelineChapterSubtitle(
                        item.work.contentType,
                        item.latestChapterSortOrder,
                        item.latestChapterTitle,
                      )
                    }}
                  </span>
                </div>

                <div class="timeline-item__chapter-mobile">
                  {{
                    formatTimelineMobileChapterText(
                      item.work.contentType,
                      item.latestChapterSortOrder,
                    )
                  }}
                </div>

                <div class="timeline-item__tags">
                  <span
                    class="timeline-type-tag"
                    :class="
                      item.work.contentType === ContentType.Novel
                        ? 'timeline-type-tag--novel'
                        : 'timeline-type-tag--manga'
                    "
                  >
                    {{ item.work.contentType === ContentType.Novel ? '小说' : '漫画' }}
                  </span>
                  <span v-if="isJustUpdated(item)" class="timeline-recent-tag">刚刚更新</span>
                </div>
              </div>
            </NuxtLink>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.timeline-section {
  width: 100%;
  padding: 0 24px 28px;
}

.timeline-card {
  border-color: var(--home-border-soft);
  border-radius: 14px;
  box-shadow: 0 6px 20px rgb(108 82 57 / 6%);
}

.timeline-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 0;
  padding-bottom: 14px;
  border-bottom: 1px solid #e5dacb;
}

.timeline-header__title-group {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.timeline-header__accent {
  display: none;
}

.timeline-header__title {
  margin: 0;
  font-family: var(--home-serif);
  font-size: 22px;
  font-weight: 900;
  line-height: 1.3;
  color: #5a402e;
  white-space: nowrap;
}

.timeline-count-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 9999px;
  background: #f0f7eb;
  color: #536b48;
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
}

.timeline-count-badge--mobile {
  display: none;
}

.timeline-day-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
  max-width: 100%;
}

.timeline-day-bar::-webkit-scrollbar {
  display: none;
}

.timeline-day-bar--mobile {
  display: none;
}

.timeline-day-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px 14px;
  border: 1px solid #ebe2d6;
  border-radius: 12px;
  background: #f9f5ee;
  color: #88705e;
  white-space: nowrap;
  cursor: pointer;
  transition:
    transform 160ms cubic-bezier(0.23, 1, 0.32, 1),
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.timeline-day-btn:active {
  transform: scale(0.97);
}

.timeline-day-btn:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}

.timeline-day-btn--active {
  background: #f5e7e2;
  border-color: #dfbbb4;
  color: #996866;
}

.timeline-day-btn__label {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
}

.timeline-day-btn__date {
  font-size: 11px;
  line-height: 1.3;
  opacity: 0.8;
}

.timeline-day-skeleton {
  flex: 0 0 auto;
  width: 86px;
  height: 34px;
  border-radius: 12px;
}

.timeline-list-body {
  position: relative;
  padding-top: 16px;
}

.timeline-day-swap {
  animation: timeline-day-enter 160ms cubic-bezier(0.23, 1, 0.32, 1) both;
}

@keyframes timeline-day-enter {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes timeline-day-enter-reduced {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.timeline-mobile-rail,
.timeline-mobile-dot {
  display: none;
}

.timeline-items-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.timeline-item-wrap {
  position: relative;
  min-width: 0;
}

.timeline-item {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px;
  border: 1px solid #ebe2d6;
  border-radius: 12px;
  background: #fdfaf5;
  color: inherit;
  text-decoration: none;
  transition:
    transform 0.34s cubic-bezier(0.34, 1.56, 0.64, 1),
    box-shadow 0.25s ease,
    border-color 160ms ease;
}

.timeline-item:active {
  transform: scale(0.98);
}

@media (hover: hover) and (pointer: fine) {
  .timeline-item:hover {
    transform: translateY(-3px);
    box-shadow: 0 8px 18px rgb(108 82 57 / 9%);
  }

  .timeline-item:hover .timeline-item__title {
    color: #d84d70;
  }
}

.timeline-item:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}

.timeline-item--recent {
  background: #fff7f8;
  border-color: #f6d1d8;
}

.timeline-item--skeleton {
  cursor: default;
}

.timeline-cover {
  position: relative;
  flex-shrink: 0;
  width: 56px;
  height: 80px;
  overflow: hidden;
  border-radius: 6px 10px 10px 6px;
  background: #fffdf8;
  box-shadow: 0 8px 18px -6px rgb(90 70 61 / 24%);
}

.timeline-cover::before {
  content: '';
  position: absolute;
  inset-block: 0;
  left: 0;
  width: 7px;
  background: linear-gradient(90deg, rgb(45 30 22 / 24%), rgb(255 255 255 / 28%) 55%, transparent);
  z-index: 3;
  pointer-events: none;
}

.timeline-cover__img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
}

.timeline-item__info {
  flex: 1;
  min-width: 0;
}

.timeline-item__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.timeline-item__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  color: #4a372f;
  transition: color 150ms ease;
}

.timeline-item__time {
  flex-shrink: 0;
  padding: 2px 6px;
  border-radius: 4px;
  background: #f4eee4;
  color: #88705e;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.3;
}

.timeline-item__chapter-desktop {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-top: 6px;
}

.timeline-item__chapter-pill {
  flex-shrink: 0;
  padding: 2px 6px;
  border-radius: 4px;
  background: #f5ede0;
  color: #765b46;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
}

.timeline-item__chapter-subtitle {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #765b46;
  font-size: 12px;
  line-height: 1.4;
}

.timeline-item__chapter-mobile {
  display: none;
}

.timeline-item__tags {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.timeline-type-tag,
.timeline-recent-tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 11px;
  line-height: 1.4;
}

.timeline-type-tag--manga {
  background: #edf0df;
  color: #6f7050;
}

.timeline-type-tag--novel {
  background: #f7e5df;
  color: #8b5f58;
}

.timeline-recent-tag {
  background: #fff0f3;
  color: #d84d70;
  font-weight: 600;
}

.timeline-state {
  padding: 24px 0 8px;
}

.timeline-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 128px;
  padding: 24px 12px;
  text-align: center;
}

.timeline-empty__text {
  margin: 0;
  color: #9b8674;
  font-size: 13px;
  line-height: 1.6;
}

.timeline-skeleton-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.timeline-skeleton-title {
  width: 62%;
  height: 18px;
  border-radius: 6px;
}

.timeline-skeleton-time {
  width: 44px;
  height: 18px;
  border-radius: 4px;
}

.timeline-skeleton-chapter {
  display: block;
  width: 72%;
  height: 16px;
  margin-top: 8px;
  border-radius: 4px;
}

.timeline-skeleton-tag {
  display: block;
  width: 44px;
  height: 18px;
  margin-top: 8px;
  border-radius: 4px;
}

@media (max-width: 760px) {
  .timeline-section {
    padding: 12px 14px 16px;
    min-height: calc(100svh - 57px - 45px - var(--site-bottom-nav-offset, 48px));
    display: flex;
    flex-direction: column;
  }

  .timeline-card {
    flex: 1;
    display: flex;
    flex-direction: column;
    max-width: none;
    padding: 16px;
  }

  .timeline-state,
  .timeline-empty {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .timeline-header {
    padding-top: 0;
    padding-bottom: 10px;
    gap: 8px;
  }

  .timeline-header__title-group {
    gap: 6px;
  }

  .timeline-header__accent {
    display: inline-block;
    width: 6px;
    height: 16px;
    border-radius: 9999px;
    background: #c3c6af;
  }

  .timeline-header__title {
    font-size: 18px;
    color: #4a372f;
  }

  .timeline-count-badge--desktop,
  .timeline-day-bar--desktop {
    display: none;
  }

  .timeline-count-badge--mobile {
    display: inline-flex;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 500;
  }

  .timeline-day-bar--mobile {
    display: flex;
    padding: 12px 0;
  }

  .timeline-day-btn--stacked {
    flex-direction: column;
    gap: 1px;
    padding: 6px 12px;
  }

  .timeline-day-btn--stacked .timeline-day-btn__label {
    font-size: 12px;
    line-height: 1.25;
  }

  .timeline-day-btn--stacked .timeline-day-btn__date {
    font-size: 10px;
    line-height: 1.2;
  }

  .timeline-day-skeleton--mobile {
    width: 54px;
    height: 44px;
  }

  .timeline-list-body {
    padding-top: 0;
    padding-left: 16px;
  }

  .timeline-mobile-rail {
    display: block;
    position: absolute;
    left: 5px;
    top: 8px;
    bottom: 8px;
    width: 2px;
    background: repeating-linear-gradient(
      180deg,
      #d8c8b6 0,
      #d8c8b6 4px,
      transparent 4px,
      transparent 8px
    );
  }

  .timeline-items-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }

  .timeline-mobile-dot {
    display: block;
    position: absolute;
    left: -15px;
    top: 16px;
    width: 10px;
    height: 10px;
    border: 2px solid #fffdf8;
    border-radius: 9999px;
    background: #c3c6af;
  }

  .timeline-mobile-dot--recent {
    background: #d84d70;
  }

  .timeline-item {
    padding: 10px;
    gap: 12px;
  }

  .timeline-cover {
    width: 48px;
    height: 64px;
  }

  .timeline-item__title {
    font-size: 12px;
  }

  .timeline-item__time {
    padding: 0;
    background: transparent;
    color: #a28b73;
    font-size: 11px;
  }

  .timeline-item__chapter-desktop {
    display: none;
  }

  .timeline-item__chapter-mobile {
    display: block;
    margin-top: 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: #8f5e53;
    font-size: 11px;
    font-weight: 500;
    line-height: 1.4;
  }

  .timeline-item__tags {
    margin-top: 6px;
  }

  .timeline-type-tag,
  .timeline-recent-tag {
    padding: 2px 6px;
    font-size: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .timeline-day-btn,
  .timeline-item,
  .timeline-item__title {
    transition: none;
  }

  .timeline-day-swap {
    animation: timeline-day-enter-reduced 120ms ease both;
  }
}
</style>

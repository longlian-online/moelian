<script setup lang="ts">
import type { PublicWorkRankingItem, PublicWorkRankingPeriod } from '@moelian/contracts/public';
import defaultCover from '~/assets/images/default.webp';
import errorCover from '~/assets/images/error-default.webp';
import type { HotRankingTypeFilter } from '~/utils/hotRanking';

const SKELETON_GRID_COUNT = 6;

const publicApi = usePublicApi();

const selectedPeriod = ref<PublicWorkRankingPeriod>('day');
const selectedType = ref<HotRankingTypeFilter>('all');
const items = ref<Array<PublicWorkRankingItem>>([]);
const loading = ref(true);
const errorMessage = ref<string | null>(null);
const ruleOpen = ref(false);
const ruleWrapRef = useTemplateRef<HTMLElement>('ruleWrapRef');
const rulePopoverId = useId();
const failedCoverIds = ref<Set<number>>(new Set());

const sessionCache = new Map<string, Array<PublicWorkRankingItem>>();
let activeController: AbortController | null = null;
let loadSeq = 0;

const activeTypeIndex = computed(() => {
  const index = HOT_RANKING_TYPE_OPTIONS.findIndex((option) => option.value === selectedType.value);
  return index >= 0 ? index : 0;
});

const podiumSlots = computed(() => buildHotRankingPodiumSlots(items.value));
const gridItems = computed(() => buildHotRankingGridItems(items.value));

const resolveCoverSrc = (item: PublicWorkRankingItem): string => {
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

const loadRankings = async (forceRefresh = false) => {
  const period = selectedPeriod.value;
  const typeFilter = selectedType.value;
  const cacheKey = buildHotRankingCacheKey(period, typeFilter);

  if (!forceRefresh) {
    const cached = sessionCache.get(cacheKey);
    if (cached) {
      activeController?.abort();
      activeController = null;
      loadSeq++;
      items.value = cached;
      loading.value = false;
      errorMessage.value = null;
      return;
    }
  }

  const seq = ++loadSeq;
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;

  loading.value = true;
  errorMessage.value = null;

  try {
    const contentType = resolveHotRankingContentType(typeFilter);
    const result = await publicApi.works.rankings(
      {
        query: {
          period,
          limit: HOT_RANKING_LIMIT,
          ...(contentType ? { contentType } : {}),
        },
      },
      { signal: controller.signal },
    );
    if (seq !== loadSeq || controller.signal.aborted) return;

    sessionCache.set(cacheKey, result.items);
    items.value = result.items;
  } catch {
    if (seq !== loadSeq || controller.signal.aborted) return;
    errorMessage.value = '热度排行榜加载失败，请稍后重试';
  } finally {
    if (seq === loadSeq) {
      loading.value = false;
    }
  }
};

const selectType = (filter: HotRankingTypeFilter) => {
  if (selectedType.value === filter) return;
  selectedType.value = filter;
  void loadRankings();
};

const selectPeriod = (period: PublicWorkRankingPeriod) => {
  if (selectedPeriod.value === period) return;
  selectedPeriod.value = period;
  void loadRankings();
};

const toggleRulePopover = () => {
  ruleOpen.value = !ruleOpen.value;
};

const handleDocumentClick = (event: MouseEvent) => {
  if (!ruleOpen.value) return;
  const target = event.target;
  if (ruleWrapRef.value && target instanceof Node && ruleWrapRef.value.contains(target)) {
    return;
  }
  ruleOpen.value = false;
};

const handleDocumentKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && ruleOpen.value) {
    ruleOpen.value = false;
  }
};

onMounted(() => {
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('keydown', handleDocumentKeydown);
  void loadRankings();
});

onBeforeUnmount(() => {
  loadSeq++;
  activeController?.abort();
  activeController = null;
  document.removeEventListener('click', handleDocumentClick);
  document.removeEventListener('keydown', handleDocumentKeydown);
});
</script>

<template>
  <div class="ranking-section">
    <div class="ranking-card">
      <div class="ranking-ribbon" aria-hidden="true" />

      <div class="ranking-header">
        <div class="ranking-header__title-group">
          <h2 class="ranking-header__title">热度排行榜</h2>
          <div ref="ruleWrapRef" class="ranking-rule-wrap">
            <button
              type="button"
              class="ranking-rule-btn"
              aria-label="查看榜单统计规则"
              :aria-controls="rulePopoverId"
              :aria-expanded="ruleOpen"
              @click.stop="toggleRulePopover"
            >
              ?
            </button>
            <div
              :id="rulePopoverId"
              class="ranking-rule-popover"
              :class="{ 'is-open': ruleOpen }"
              role="tooltip"
            >
              {{ HOT_RANKING_RULE_TEXT }}
            </div>
          </div>
        </div>

        <div
          class="ranking-type-bar"
          role="tablist"
          aria-label="榜单内容分类筛选"
          :style="{ '--ranking-type-index': String(activeTypeIndex) }"
        >
          <span class="ranking-type-pill" aria-hidden="true" />
          <button
            v-for="option in HOT_RANKING_TYPE_OPTIONS"
            :key="option.value"
            type="button"
            role="tab"
            class="ranking-type-btn"
            :class="{ 'is-active': selectedType === option.value }"
            :aria-selected="selectedType === option.value"
            @click="selectType(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <div class="ranking-period-bar" role="tablist" aria-label="榜单统计周期切换">
        <button
          v-for="option in HOT_RANKING_PERIOD_OPTIONS"
          :key="option.value"
          type="button"
          role="tab"
          class="ranking-period-btn"
          :class="{ 'is-active': selectedPeriod === option.value }"
          :aria-selected="selectedPeriod === option.value"
          @click="selectPeriod(option.value)"
        >
          {{ option.label }}
        </button>
      </div>

      <div v-if="errorMessage" class="ranking-state">
        <p class="ranking-state__text">{{ errorMessage }}</p>
        <button type="button" class="ranking-state__retry" @click="loadRankings(true)">
          重新加载
        </button>
      </div>

      <div v-else-if="loading && items.length === 0" class="ranking-body" aria-hidden="true">
        <div class="ranking-podium">
          <div class="ranking-podium-skeleton">
            <div class="ranking-podium-skeleton__cover moelian-skeleton" />
            <div class="ranking-podium-skeleton__line moelian-skeleton" />
          </div>
          <div class="ranking-podium-skeleton ranking-podium-skeleton--first">
            <div class="ranking-podium-skeleton__cover moelian-skeleton" />
            <div class="ranking-podium-skeleton__line moelian-skeleton" />
          </div>
          <div class="ranking-podium-skeleton">
            <div class="ranking-podium-skeleton__cover moelian-skeleton" />
            <div class="ranking-podium-skeleton__line moelian-skeleton" />
          </div>
        </div>

        <div class="ranking-grid">
          <div v-for="n in SKELETON_GRID_COUNT" :key="n" class="ranking-grid-skeleton">
            <div class="ranking-grid-skeleton__cover moelian-skeleton" />
            <div class="ranking-grid-skeleton__title moelian-skeleton" />
            <div class="ranking-grid-skeleton__heat moelian-skeleton" />
          </div>
        </div>
      </div>

      <div v-else-if="items.length === 0" class="ranking-state">
        <p class="ranking-state__text">本周期暂无上榜作品，稍后再来看看吧</p>
      </div>

      <div v-else class="ranking-body" :class="{ 'is-refreshing': loading }">
        <div class="ranking-podium">
          <template v-for="slot in podiumSlots" :key="slot.tier">
            <NuxtLink
              v-if="slot.item"
              :to="resolveHotRankingWorkPath(slot.item)"
              class="ranking-podium-card"
              :class="`ranking-podium-card--tier-${slot.tier}`"
            >
              <span class="ranking-podium-badge" aria-hidden="true">
                {{ slot.item.rank }}
              </span>
              <div class="ranking-podium-frame">
                <div class="ranking-cover-frame">
                  <img
                    :src="resolveCoverSrc(slot.item)"
                    :alt="`${slot.item.work.title} 封面`"
                    class="ranking-cover-img"
                    loading="lazy"
                    decoding="async"
                    draggable="false"
                    @error="handleCoverError(slot.item.work.id)"
                  />
                </div>
              </div>
              <div class="ranking-podium-chevron">
                <div class="ranking-podium-title" :title="slot.item.work.title">
                  {{ slot.item.work.title }}
                </div>
                <div class="ranking-podium-heat">
                  <svg
                    class="ranking-heat-icon"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      d="M17.66 11.2c-.23-.3-.51-.56-.77-.82-.67-.6-1.43-1.03-2.07-1.66C13.33 7.26 13 4.85 13.95 3c-.95.23-1.78.75-2.49 1.32-2.59 2.08-3.61 5.75-2.39 8.9.04.1.08.2.08.33 0 .22-.15.42-.35.5-.23.1-.47.04-.66-.12a.58.58 0 0 1-.14-.17c-1.13-1.43-1.31-3.48-.55-5.12C5.78 10 4.87 12.3 5 14.47c.06.5.12 1 .29 1.5.14.6.41 1.2.71 1.73 1.08 1.73 2.95 2.97 4.96 3.22 2.14.27 4.43-.12 6.07-1.6 1.83-1.66 2.47-4.32 1.53-6.6l-.13-.26c-.21-.46-.77-1.26-.77-1.26m-3.16 6.3c-.28.24-.74.5-1.1.6-1.12.4-2.24-.16-2.9-.82 1.19-.28 1.9-1.16 2.11-2.05.17-.8-.15-1.46-.28-2.23-.12-.74-.1-1.37.17-2.06.19.38.39.76.63 1.06.77 1 1.98 1.44 2.24 2.8.04.14.06.28.06.43.03.82-.33 1.72-.93 2.27Z"
                    />
                  </svg>
                  <span class="ranking-heat-text">
                    {{ formatRankingHeatScore(slot.item.heatScore) }}
                  </span>
                </div>
              </div>
            </NuxtLink>
            <div v-else class="ranking-podium-placeholder" aria-hidden="true" />
          </template>
        </div>

        <div v-if="gridItems.length > 0" class="ranking-grid">
          <NuxtLink
            v-for="item in gridItems"
            :key="item.work.id"
            :to="resolveHotRankingWorkPath(item)"
            class="ranking-grid-card"
          >
            <div class="ranking-grid-cover">
              <div class="ranking-cover-frame">
                <img
                  :src="resolveCoverSrc(item)"
                  :alt="`${item.work.title} 封面`"
                  class="ranking-cover-img"
                  loading="lazy"
                  decoding="async"
                  draggable="false"
                  @error="handleCoverError(item.work.id)"
                />
              </div>
              <span class="ranking-grid-badge">TOP{{ item.rank }}</span>
            </div>
            <div class="ranking-grid-title" :title="item.work.title">
              {{ item.work.title }}
            </div>
            <div class="ranking-grid-heat">
              <svg
                class="ranking-heat-icon"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path
                  d="M17.66 11.2c-.23-.3-.51-.56-.77-.82-.67-.6-1.43-1.03-2.07-1.66C13.33 7.26 13 4.85 13.95 3c-.95.23-1.78.75-2.49 1.32-2.59 2.08-3.61 5.75-2.39 8.9.04.1.08.2.08.33 0 .22-.15.42-.35.5-.23.1-.47.04-.66-.12a.58.58 0 0 1-.14-.17c-1.13-1.43-1.31-3.48-.55-5.12C5.78 10 4.87 12.3 5 14.47c.06.5.12 1 .29 1.5.14.6.41 1.2.71 1.73 1.08 1.73 2.95 2.97 4.96 3.22 2.14.27 4.43-.12 6.07-1.6 1.83-1.66 2.47-4.32 1.53-6.6l-.13-.26c-.21-.46-.77-1.26-.77-1.26m-3.16 6.3c-.28.24-.74.5-1.1.6-1.12.4-2.24-.16-2.9-.82 1.19-.28 1.9-1.16 2.11-2.05.17-.8-.15-1.46-.28-2.23-.12-.74-.1-1.37.17-2.06.19.38.39.76.63 1.06.77 1 1.98 1.44 2.24 2.8.04.14.06.28.06.43.03.82-.33 1.72-.93 2.27Z"
                />
              </svg>
              <span class="ranking-heat-text">
                {{ formatRankingHeatScore(item.heatScore) }}
              </span>
            </div>
          </NuxtLink>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ranking-section {
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  padding: 20px 24px 36px;
}

.ranking-card {
  position: relative;
  background: #fffdf8;
  border: 1px solid #e6d7c4;
  border-radius: 16px;
  box-shadow: 0 8px 24px rgba(102, 74, 58, 0.08);
  padding: 24px;
}

.ranking-ribbon {
  position: absolute;
  top: 0;
  left: 28px;
  width: 22px;
  height: 28px;
  background: #c68d85;
  clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 78%, 0 100%);
  pointer-events: none;
}

.ranking-header {
  padding-top: 8px;
  padding-bottom: 14px;
  border-bottom: 1px dashed #e3d5c3;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.ranking-header__title-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.ranking-header__title {
  margin: 0;
  font-family: var(--font-serif-editorial, Georgia, 'Noto Serif SC', serif);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
  color: #5a463d;
  white-space: nowrap;
}

.ranking-rule-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.ranking-rule-btn {
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 9999px;
  border: 1px solid #d8c8b6;
  background: transparent;
  color: #9b8674;
  font-size: 12px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    color 0.16s ease,
    border-color 0.16s ease,
    transform 0.16s ease;
}

.ranking-rule-btn:hover,
.ranking-rule-btn:focus-visible {
  color: #654e40;
  border-color: #c68d85;
  outline: none;
}

.ranking-rule-btn:active {
  transform: scale(0.94);
}

.ranking-rule-popover {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  z-index: 40;
  width: 256px;
  padding: 8px 10px;
  border-radius: 10px;
  background: #fffdf8;
  border: 1px solid #e2d4c2;
  box-shadow: 0 10px 24px rgba(74, 55, 47, 0.14);
  color: #654e40;
  font-size: 11px;
  line-height: 1.5;
  text-align: left;
  pointer-events: none;
  opacity: 0;
  transform: translateY(4px) scale(0.96);
  transform-origin: top left;
  transition:
    opacity 120ms ease-out,
    transform 120ms ease-out;
}

.ranking-rule-popover.is-open {
  opacity: 1;
  transform: translateY(0) scale(1);
  pointer-events: auto;
  transition:
    opacity 160ms ease-out,
    transform 160ms ease-out;
}

@media (hover: hover) and (pointer: fine) {
  .ranking-rule-wrap:hover .ranking-rule-popover,
  .ranking-rule-wrap:focus-within .ranking-rule-popover {
    opacity: 1;
    transform: translateY(0) scale(1);
    pointer-events: auto;
    transition:
      opacity 160ms ease-out,
      transform 160ms ease-out;
  }
}

.ranking-type-bar {
  position: relative;
  display: inline-grid;
  grid-template-columns: repeat(3, minmax(48px, 1fr));
  align-items: center;
  padding: 2px;
  border-radius: 8px;
  background: #f4eee4;
  flex-shrink: 0;
}

.ranking-type-pill {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 2px;
  width: calc((100% - 4px) / 3);
  border-radius: 6px;
  background: #fffdf8;
  box-shadow: 0 1px 3px rgba(90, 70, 61, 0.1);
  transform: translateX(calc(var(--ranking-type-index, 0) * 100%));
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}

.ranking-type-btn {
  position: relative;
  z-index: 1;
  padding: 4px 12px;
  border: none;
  background: transparent;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  color: #88705e;
  white-space: nowrap;
  cursor: pointer;
  transition: color 160ms ease;
}

.ranking-type-btn.is-active {
  color: #5a463d;
  font-weight: 600;
}

.ranking-period-bar {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  max-width: 448px;
  margin: 16px auto 28px;
}

.ranking-period-btn {
  padding: 8px 12px;
  border-radius: 9999px;
  border: 1px solid #ebe2d6;
  background: #f9f5ee;
  color: #765b46;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    color 160ms ease,
    box-shadow 160ms ease,
    transform 140ms ease;
}

.ranking-period-btn:hover {
  border-color: #e2cfc0;
  color: #5a463d;
}

.ranking-period-btn:active {
  transform: scale(0.97);
}

.ranking-period-btn.is-active {
  background: #f5e7e2;
  border-color: #e5c3bc;
  color: #d84d70;
}

.ranking-body {
  transition: opacity 160ms ease;
}

.ranking-body.is-refreshing {
  opacity: 0.62;
}

.ranking-podium {
  display: grid;
  grid-template-columns: 1fr 1.16fr 1fr;
  gap: 24px;
  max-width: 620px;
  margin: 0 auto 28px;
  align-items: end;
  padding-top: 8px;
}

.ranking-podium-placeholder {
  min-width: 0;
}

.ranking-podium-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  text-decoration: none;
  color: inherit;
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

.ranking-podium-card:hover {
  transform: translateY(-3px);
}

.ranking-podium-card:active {
  transform: scale(0.98);
}

.ranking-podium-card--tier-1 {
  margin-top: -12px;
}

.ranking-podium-badge {
  position: absolute;
  top: -10px;
  right: 4px;
  z-index: 2;
  width: 28px;
  height: 28px;
  border-radius: 9999px;
  border: 2px solid #fffdf8;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  color: #ffffff;
  box-shadow: 0 3px 8px rgba(74, 55, 47, 0.18);
}

.ranking-podium-card--tier-1 .ranking-podium-badge {
  background: linear-gradient(135deg, #f4ca6d, #d99b38);
}

.ranking-podium-card--tier-2 .ranking-podium-badge {
  background: linear-gradient(135deg, #c2d1cf, #8fa3a8);
}

.ranking-podium-card--tier-3 .ranking-podium-badge {
  background: linear-gradient(135deg, #e2a783, #c67c52);
}

.ranking-podium-frame {
  width: 100%;
  aspect-ratio: 228 / 320;
  border-radius: 12px 12px 0 0;
  padding: 4px 4px 0;
  border-bottom: none;
}

.ranking-podium-card--tier-1 .ranking-podium-frame {
  background: linear-gradient(180deg, #fffaf0 0%, #f9ebd0 100%);
  border: 1px solid #ecd3a4;
  border-bottom: none;
}

.ranking-podium-card--tier-2 .ranking-podium-frame {
  background: linear-gradient(180deg, #fafcfc 0%, #e7efef 100%);
  border: 1px solid #d6e2e4;
  border-bottom: none;
}

.ranking-podium-card--tier-3 .ranking-podium-frame {
  background: linear-gradient(180deg, #fdf8f4 0%, #f4e2d5 100%);
  border: 1px solid #ebd2c1;
  border-bottom: none;
}

.ranking-cover-frame {
  width: 100%;
  height: 100%;
  border-radius: 8px;
  overflow: hidden;
  background: #ede4d6;
  user-select: none;
}

.ranking-cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top;
  display: block;
}

.ranking-podium-chevron {
  width: 100%;
  padding: 8px 10px 16px;
  text-align: center;
  clip-path: polygon(0 0, 100% 0, 100% 82%, 50% 100%, 0 82%);
}

.ranking-podium-card--tier-1 .ranking-podium-chevron {
  background: linear-gradient(180deg, #fffaf0 0%, #f9ebd0 100%);
  border-inline: 1px solid #ecd3a4;
}

.ranking-podium-card--tier-2 .ranking-podium-chevron {
  background: linear-gradient(180deg, #fafcfc 0%, #e7efef 100%);
  border-inline: 1px solid #d6e2e4;
}

.ranking-podium-card--tier-3 .ranking-podium-chevron {
  background: linear-gradient(180deg, #fdf8f4 0%, #f4e2d5 100%);
  border-inline: 1px solid #ebd2c1;
}

.ranking-podium-title {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.35;
  color: #3a2b24;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ranking-podium-heat {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.3;
  color: #8c7666;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  max-width: 100%;
}

.ranking-heat-icon {
  width: 13px;
  height: 13px;
  color: #df6b57;
  flex-shrink: 0;
}

.ranking-heat-text {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ranking-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 16px;
  padding-top: 20px;
  border-top: 1px dashed #e3d5c3;
}

.ranking-grid-card {
  min-width: 0;
  text-decoration: none;
  color: inherit;
  display: block;
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

.ranking-grid-card:hover {
  transform: translateY(-2px);
}

.ranking-grid-card:active {
  transform: scale(0.98);
}

.ranking-grid-cover {
  position: relative;
  aspect-ratio: 3 / 4;
  border-radius: 8px;
  overflow: hidden;
}

.ranking-grid-badge {
  position: absolute;
  top: 6px;
  right: 6px;
  padding: 2px 6px;
  border-radius: 9999px;
  background: rgba(58, 43, 36, 0.78);
  color: #fffaf1;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 0.01em;
}

.ranking-grid-title {
  margin-top: 6px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.35;
  color: #3a2b24;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 160ms ease;
}

.ranking-grid-card:hover .ranking-grid-title {
  color: #d84d70;
}

.ranking-grid-heat {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.3;
  color: #a18d7d;
  display: flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
}

.ranking-state {
  padding: 44px 16px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.ranking-state__text {
  margin: 0;
  font-size: 13px;
  color: #8c7666;
}

.ranking-state__retry {
  padding: 6px 16px;
  border-radius: 9999px;
  border: 1px solid #dfccba;
  background: #faf5ec;
  color: #5a463d;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.ranking-state__retry:hover {
  background: #f4eadc;
}

.ranking-podium-skeleton {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ranking-podium-skeleton--first {
  margin-top: -12px;
}

.ranking-podium-skeleton__cover {
  width: 100%;
  aspect-ratio: 228 / 320;
  border-radius: 12px;
}

.ranking-podium-skeleton__line {
  width: 72%;
  height: 14px;
  margin: 0 auto;
  border-radius: 6px;
}

.ranking-grid-skeleton__cover {
  width: 100%;
  aspect-ratio: 3 / 4;
  border-radius: 8px;
}

.ranking-grid-skeleton__title {
  margin-top: 8px;
  width: 86%;
  height: 13px;
  border-radius: 5px;
}

.ranking-grid-skeleton__heat {
  margin-top: 5px;
  width: 58%;
  height: 11px;
  border-radius: 5px;
}

.moelian-skeleton {
  background: linear-gradient(90deg, #f3ece2 25%, #ece2d4 50%, #f3ece2 75%);
  background-size: 200% 100%;
  animation: rankingShimmer 1.4s infinite linear;
}

@keyframes rankingShimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

@media (max-width: 760px) {
  .ranking-section {
    padding: 12px 14px 20px;
  }

  .ranking-card {
    padding: 16px 16px 14px;
    border-radius: 16px;
    background: linear-gradient(180deg, #fdf2f4 0%, #fffdf8 24%, #fffdf8 100%);
    box-shadow: 0 2px 10px rgba(102, 74, 58, 0.06);
  }

  .ranking-ribbon {
    display: none;
  }

  .ranking-header {
    padding-top: 0;
    padding-bottom: 0;
    border-bottom: none;
    gap: 8px;
  }

  .ranking-header__title {
    font-size: 16px;
    color: #3a2b24;
  }

  .ranking-rule-btn {
    width: 16px;
    height: 16px;
    font-size: 10px;
  }

  .ranking-rule-popover {
    width: 224px;
    left: -44px;
  }

  .ranking-type-bar {
    grid-template-columns: repeat(3, minmax(42px, 1fr));
    border-radius: 9999px;
    background: rgba(244, 238, 228, 0.9);
  }

  .ranking-type-pill {
    border-radius: 9999px;
  }

  .ranking-type-btn {
    padding: 3px 10px;
    font-size: 11px;
    border-radius: 9999px;
  }

  .ranking-period-bar {
    gap: 8px;
    max-width: none;
    margin: 14px 0 20px;
  }

  .ranking-period-btn {
    padding: 6px 8px;
    background: #fffdf8;
  }

  .ranking-period-btn.is-active {
    background: #fce7ec;
    border-color: #f3c4cf;
    color: #d84d70;
    box-shadow: 0 2px 8px rgba(216, 77, 112, 0.14);
  }

  .ranking-podium {
    grid-template-columns: 1fr 1.14fr 1fr;
    gap: 8px;
    max-width: none;
    margin-bottom: 16px;
  }

  .ranking-podium-card--tier-1,
  .ranking-podium-skeleton--first {
    margin-top: -8px;
  }

  .ranking-podium-badge {
    width: 24px;
    height: 24px;
    top: -8px;
    right: 2px;
    font-size: 11px;
  }

  .ranking-podium-chevron {
    padding: 8px 6px 16px;
  }

  .ranking-podium-heat {
    font-size: 11px;
  }

  .ranking-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
    padding-top: 14px;
  }

  .ranking-grid-cover,
  .ranking-grid-skeleton__cover {
    aspect-ratio: 228 / 320;
  }

  .ranking-grid-heat {
    font-size: 11px;
  }

  .ranking-heat-icon {
    width: 12px;
    height: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ranking-type-pill,
  .ranking-rule-popover,
  .ranking-podium-card,
  .ranking-grid-card,
  .ranking-period-btn,
  .ranking-body {
    transition: none;
  }

  .moelian-skeleton {
    animation: none;
  }
}
</style>

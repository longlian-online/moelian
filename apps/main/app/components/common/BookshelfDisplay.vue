<script setup lang="ts">
import { NuxtLink } from '#components';
import { analyzeWorkSearchMatchWithParsed, parseWorkSearchQuery } from '@moelian/contracts/common';
import type { WorkSearchMatch } from '@moelian/contracts/common';
import type { UserShelfWork } from '@moelian/contracts/user';
import { resolveWorkDetailPath } from '~/lib/shelf/format';

type BookshelfWorkCard = Omit<UserShelfWork, 'lastChapterPublishedAt'> & {
  group?: string | null;
};

interface ShelfPair {
  key: string;
  startIndex: number;
  items: Array<BookshelfWorkCard | null>;
}

interface ShelfGroup {
  key: string;
  startIndex: number;
  items: Array<BookshelfWorkCard | null>;
  pairs: Array<ShelfPair>;
}

const props = defineProps<{
  works: Array<BookshelfWorkCard>;
  loading?: boolean;
  editing?: boolean;
  hideBookmarks?: boolean;
  hideTooltip?: boolean;
  selectedIds?: Set<number>;
  highlightQuery?: string;
  exitingIds?: ReadonlySet<number>;
}>();

const emit = defineEmits<{
  'select:toggle': [workId: number];
  'work:click': [work: BookshelfWorkCard, index: number];
}>();

const slots = defineSlots<{
  default?(): unknown;
  bookOverlay?(slotProps: { work: BookshelfWorkCard; index: number }): unknown;
  cardAction?(slotProps: { work: BookshelfWorkCard; index: number }): unknown;
  tooltip?(slotProps: { work: BookshelfWorkCard; index: number }): unknown;
  labelSubtext?(slotProps: { work: BookshelfWorkCard; index: number }): unknown;
}>();

interface CachedWorkMatch {
  title: string;
  author: string;
  group: string;
  match: WorkSearchMatch;
}

const parsedHighlightQuery = computed(() => parseWorkSearchQuery(props.highlightQuery ?? ''));
let cachedQueryKey = '';
let cachedEntries = new Map<number, CachedWorkMatch>();

const matchEntriesById = computed<Map<number, CachedWorkMatch>>(() => {
  const parsed = parsedHighlightQuery.value;
  if (parsed.mode === 'empty') {
    if (cachedQueryKey.length > 0) {
      cachedQueryKey = '';
      cachedEntries = new Map();
    }
    return cachedEntries;
  }

  const nextQueryKey = props.highlightQuery?.trim() ?? '';
  if (nextQueryKey !== cachedQueryKey) {
    cachedQueryKey = nextQueryKey;
    cachedEntries = new Map();
  }

  const nextEntries = new Map<number, CachedWorkMatch>();
  for (const work of props.works) {
    const groupText = work.group ?? '';
    const cached = cachedEntries.get(work.id);
    if (
      cached &&
      cached.title === work.title &&
      cached.author === work.author &&
      cached.group === groupText
    ) {
      nextEntries.set(work.id, cached);
      continue;
    }
    nextEntries.set(work.id, {
      title: work.title,
      author: work.author,
      group: groupText,
      match: analyzeWorkSearchMatchWithParsed(work, parsed),
    });
  }
  cachedEntries = nextEntries;
  return nextEntries;
});

const getWorkMatch = (work: BookshelfWorkCard | null): WorkSearchMatch | undefined =>
  work ? matchEntriesById.value.get(work.id)?.match : undefined;

const shouldShowGroupSubtitle = (work: BookshelfWorkCard): boolean => {
  if (!work.group?.trim()) return false;
  const match = getWorkMatch(work);
  return Boolean(match && match.fieldTiers.group > match.fieldTiers.author);
};

const DESKTOP_SHELF_COLUMNS = 4;
const MOBILE_SHELF_COLUMNS = 2;
const LOADING_GROUP_COUNT = 2;
// 移动端首屏 4 本、PC 端首屏 8 本：同构 SSR 下前 4 本高优加载，5-8 本取消懒加载避免 PC 第二行成为延迟 LCP。
const HIGH_PRIORITY_COVER_COUNT = 4;
const EAGER_COVER_COUNT = 8;

const { isMobile } = useDevice();
const safariBook3dWorkaround = useSafariBook3dWorkaround();
const activeTooltip = shallowRef<{
  target: HTMLElement;
  work: BookshelfWorkCard;
  index: number;
} | null>(null);
const activeTooltipMatch = computed(() => getWorkMatch(activeTooltip.value?.work ?? null));

const supportsHover = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(hover: hover)').matches;

const showCardTooltip = (
  event: PointerEvent | FocusEvent,
  work: BookshelfWorkCard | null,
  index: number,
) => {
  if (!work || props.editing || props.hideTooltip || !supportsHover()) return;
  if ('pointerType' in event && event.pointerType === 'touch') return;
  const target = event.currentTarget;
  if (target instanceof HTMLElement) {
    activeTooltip.value = { target, work, index };
  }
};

const hideCardTooltip = (event?: PointerEvent | FocusEvent) => {
  if (!event) {
    activeTooltip.value = null;
    return;
  }
  const target = event.currentTarget;
  if (
    activeTooltip.value &&
    target instanceof HTMLElement &&
    activeTooltip.value.target === target
  ) {
    activeTooltip.value = null;
  }
};

watch(isMobile, (mobile) => {
  if (mobile) {
    activeTooltip.value = null;
  }
});

watch(
  () => [props.editing, props.works, props.hideTooltip] as const,
  () => {
    activeTooltip.value = null;
  },
);

onDeactivated(() => {
  activeTooltip.value = null;
});

onBeforeUnmount(() => {
  activeTooltip.value = null;
});

const shelfGroups = computed<Array<ShelfGroup>>(() => {
  if (props.loading) {
    const pairsPerGroup = DESKTOP_SHELF_COLUMNS / MOBILE_SHELF_COLUMNS;
    return Array.from({ length: LOADING_GROUP_COUNT }, (_group, groupIndex) => {
      const groupStart = groupIndex * DESKTOP_SHELF_COLUMNS;
      return {
        key: `loading-group-${groupIndex}`,
        startIndex: groupStart,
        items: Array<null>(DESKTOP_SHELF_COLUMNS).fill(null),
        pairs: Array.from({ length: pairsPerGroup }, (_pair, pairIndex) => ({
          key: `loading-pair-${groupIndex}-${pairIndex}`,
          startIndex: groupStart + pairIndex * MOBILE_SHELF_COLUMNS,
          items: Array<null>(MOBILE_SHELF_COLUMNS).fill(null),
        })),
      };
    });
  }
  const groups: Array<ShelfGroup> = [];
  for (let i = 0; i < props.works.length; i += DESKTOP_SHELF_COLUMNS) {
    const groupItems = props.works.slice(i, i + DESKTOP_SHELF_COLUMNS);
    const pairs: Array<ShelfPair> = [];
    for (let offset = 0; offset < groupItems.length; offset += MOBILE_SHELF_COLUMNS) {
      const pairItems = groupItems.slice(offset, offset + MOBILE_SHELF_COLUMNS);
      const startIndex = i + offset;
      pairs.push({
        key: pairItems.map((work) => work.id).join('-') || `pair-${startIndex}`,
        startIndex,
        items: pairItems,
      });
    }
    groups.push({
      key: groupItems.map((work) => work.id).join('-') || `group-${i}`,
      startIndex: i,
      items: groupItems,
      pairs,
    });
  }
  return groups;
});

const handleEditItemClick = (workId: number) => {
  if (!props.editing) return;
  emit('select:toggle', workId);
};

const handleWorkNavigateClick = (work: BookshelfWorkCard, index: number) => {
  if (props.editing) return;
  emit('work:click', work, index);
};
</script>

<template>
  <div
    class="shelf-display"
    :aria-busy="props.loading"
    :class="{
      'shelf-display--mobile-tabs': Boolean(slots.default),
      'shelf-display--editing': props.editing,
      'shelf-display--no-bookmarks': props.hideBookmarks,
      'safari-book3d-workaround': safariBook3dWorkaround,
    }"
  >
    <div class="my-card-container bookshelf">
      <slot />

      <div
        v-for="(group, groupIndex) in shelfGroups"
        :key="group.key"
        class="shelf-group"
        :class="{
          'shelf-group--loading-desktop-only': props.loading && groupIndex > 0,
        }"
      >
        <div class="cards-grid">
          <div class="shelf-books-grid">
            <div v-for="pair in group.pairs" :key="pair.key" class="shelf-pair">
              <div class="shelf-pair-books">
                <div
                  v-for="(card, cardIndex) in pair.items"
                  :key="card?.id ?? `placeholder-${pair.startIndex + cardIndex}`"
                  class="book-col"
                  :data-work-id="card?.id"
                >
                  <div
                    class="my-card"
                    @pointerenter="
                      !isMobile && showCardTooltip($event, card, pair.startIndex + cardIndex)
                    "
                    @pointerleave="hideCardTooltip($event)"
                    @focusin="
                      !isMobile && showCardTooltip($event, card, pair.startIndex + cardIndex)
                    "
                    @focusout="hideCardTooltip($event)"
                  >
                    <div class="book-preview">
                      <Book3D
                        homepage
                        :cover-url="card?.coverUrl ?? null"
                        :loading="props.loading || !card"
                        :eager="Boolean(card) && pair.startIndex + cardIndex < EAGER_COVER_COUNT"
                        :fetch-priority="
                          pair.startIndex + cardIndex < HIGH_PRIORITY_COVER_COUNT
                            ? 'high'
                            : undefined
                        "
                        :title="card?.title ?? ''"
                        :author="card?.author ?? ''"
                        :spine-width="50"
                        :width="260"
                        :height="400"
                        :show-title="false"
                        :to="card && !props.editing ? resolveWorkDetailPath(card) : undefined"
                        :selectable="Boolean(card && props.editing)"
                        :selected="
                          Boolean(card && props.editing && props.selectedIds?.has(card.id))
                        "
                        @click="card && handleEditItemClick(card.id)"
                        @navigate="
                          card && handleWorkNavigateClick(card, pair.startIndex + cardIndex)
                        "
                      >
                        <template v-if="card && slots.bookOverlay" #overlay>
                          <slot
                            name="bookOverlay"
                            :work="card"
                            :index="pair.startIndex + cardIndex"
                          />
                        </template>
                      </Book3D>
                    </div>
                    <slot
                      v-if="card && slots.cardAction"
                      name="cardAction"
                      :work="card"
                      :index="pair.startIndex + cardIndex"
                    />
                  </div>
                  <ShelfBookmark
                    class="shelf-bookmark"
                    :to="card && !props.editing ? resolveWorkDetailPath(card) : undefined"
                    :artwork-key="
                      card && !props.hideBookmarks ? resolveWorkDetailPath(card) : undefined
                    "
                    :title="card?.title ?? ''"
                    :author="card?.author"
                    :title-segments="getWorkMatch(card)?.title"
                    :author-segments="getWorkMatch(card)?.author"
                    @click="
                      card &&
                      (props.editing
                        ? handleEditItemClick(card.id)
                        : handleWorkNavigateClick(card, pair.startIndex + cardIndex))
                    "
                  />
                </div>
              </div>

              <div class="shelf-board shelf-board--mobile">
                <div v-if="!props.loading" class="shelf-labels">
                  <div
                    v-for="(card, cardIndex) in pair.items"
                    :key="card?.id ?? `placeholder-${pair.startIndex + cardIndex}`"
                    class="shelf-label-slot"
                    :class="{
                      'shelf-label-slot--exiting': Boolean(card && props.exitingIds?.has(card.id)),
                    }"
                  >
                    <component
                      :is="props.editing ? 'span' : NuxtLink"
                      :to="card && !props.editing ? resolveWorkDetailPath(card) : undefined"
                      :aria-hidden="props.editing ? 'true' : undefined"
                      class="shelf-title-label"
                      :title="card ? `${card.title} · ${card.author || '未知作者'}` : ''"
                      @click="
                        card &&
                        (props.editing
                          ? handleEditItemClick(card.id)
                          : handleWorkNavigateClick(card, pair.startIndex + cardIndex))
                      "
                    >
                      <span class="shelf-book-title">
                        <HighlightText
                          v-if="card && getWorkMatch(card)"
                          :segments="getWorkMatch(card)?.title ?? []"
                        />
                        <template v-else>{{ card?.title ?? '' }}</template>
                      </span>
                      <span v-if="card" class="sr-only"> · </span>
                      <span class="shelf-book-author">
                        <slot
                          v-if="card"
                          name="labelSubtext"
                          :work="card"
                          :index="pair.startIndex + cardIndex"
                        >
                          <template v-if="shouldShowGroupSubtitle(card)">
                            汉化组：<HighlightText :segments="getWorkMatch(card)?.group ?? []" />
                          </template>
                          <HighlightText
                            v-else-if="getWorkMatch(card) && card.author"
                            :segments="getWorkMatch(card)?.author ?? []"
                          />
                          <template v-else>{{ card.author || '未知作者' }}</template>
                        </slot>
                      </span>
                    </component>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div
          class="shelf-board shelf-board--desktop"
          :class="{ 'shelf-board--desktop-labeled': props.hideBookmarks }"
        >
          <div
            v-if="props.hideBookmarks && !props.loading"
            class="shelf-labels shelf-labels--desktop"
          >
            <div
              v-for="(card, cardIndex) in group.items"
              :key="card?.id ?? `desktop-label-${group.startIndex + cardIndex}`"
              class="shelf-label-slot"
              :class="{
                'shelf-label-slot--exiting': Boolean(card && props.exitingIds?.has(card.id)),
              }"
            >
              <component
                :is="props.editing ? 'span' : NuxtLink"
                :to="card && !props.editing ? resolveWorkDetailPath(card) : undefined"
                :aria-hidden="props.editing ? 'true' : undefined"
                class="shelf-title-label"
                :title="card ? `${card.title} · ${card.author || '未知作者'}` : ''"
                @click="
                  card &&
                  (props.editing
                    ? handleEditItemClick(card.id)
                    : handleWorkNavigateClick(card, group.startIndex + cardIndex))
                "
              >
                <span class="shelf-book-title">{{ card?.title ?? '' }}</span>
                <span v-if="card" class="sr-only"> · </span>
                <span class="shelf-book-author">
                  <slot
                    v-if="card"
                    name="labelSubtext"
                    :work="card"
                    :index="group.startIndex + cardIndex"
                  >
                    {{ card.author || '未知作者' }}
                  </slot>
                </span>
              </component>
            </div>
          </div>
          <div
            v-for="side in ['left', 'right']"
            :key="side"
            class="shelf-bracket"
            aria-hidden="true"
            :class="`shelf-bracket--${side}`"
          >
            <SiteThemeImage variant="orange" class="shelf-bracket-orange" />
          </div>
        </div>
      </div>
    </div>

    <VTooltip
      v-if="activeTooltip && !isMobile && !props.editing && !props.hideTooltip"
      :model-value="Boolean(activeTooltip)"
      :target="activeTooltip.target"
      location="bottom"
      :open-on-hover="false"
      :open-on-focus="false"
      :open-on-click="false"
      :open-delay="0"
      :close-delay="0"
      transition="fade-transition"
      :max-width="320"
      content-class="shelf-work-tooltip"
      @update:model-value="!$event && (activeTooltip = null)"
    >
      <slot name="tooltip" :work="activeTooltip.work" :index="activeTooltip.index">
        <div class="shelf-tooltip-title">
          <HighlightText v-if="activeTooltipMatch" :segments="activeTooltipMatch.title" />
          <template v-else>{{ activeTooltip.work.title }}</template>
        </div>
        <div>
          作者：<HighlightText
            v-if="activeTooltipMatch && activeTooltip.work.author"
            :segments="activeTooltipMatch.author"
          /><template v-else>{{ activeTooltip.work.author || '未知' }}</template>
        </div>
        <div v-if="activeTooltipMatch && activeTooltip.work.group?.trim()">
          汉化组：<HighlightText :segments="activeTooltipMatch.group" />
        </div>
        <div>
          {{ activeTooltip.work.serialStatus === 'Serializing' ? '连载中' : '已完结' }}
          · {{ activeTooltip.work.publishedChapterCount }} 章
        </div>
      </slot>
    </VTooltip>
  </div>
</template>

<style scoped>
.my-card-container {
  padding: 0 !important;
}

.my-card {
  width: 100%;
  display: flex;
  flex-direction: column;
  transition: all 0.3s ease;
}

.my-card .book-preview {
  width: 100% !important;
  display: block;
}

.my-card :deep(.book-3d-container) {
  width: 100% !important;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 0 !important;
  margin: 0 !important;
  box-sizing: border-box;
}

.my-card :deep(.book-3d-wrapper) {
  height: 100% !important;
}

.my-card :deep(.book-cover-main),
.my-card :deep(.book-cover-image) {
  width: 100% !important;
  height: 100% !important;
}

.shelf-display--editing .my-card :deep(.book-cover-link) {
  cursor: pointer;
}

.bookshelf {
  position: relative;
  width: 100%;
  margin-inline: auto;
  --wood:
    repeating-linear-gradient(
      1deg,
      transparent 0 3px,
      rgba(142, 104, 56, 0.055) 4px 5px,
      transparent 6px 11px
    ),
    linear-gradient(95deg, #eedec0, #f6e9cc 35%, #e9d8b7 75%, #f3e5c6);
  border-radius: 0;
  border-top: 0;
  padding-top: 22px !important;
  padding-bottom: 100px !important;
  background:
    repeating-linear-gradient(
      0deg,
      transparent 0 13px,
      rgba(255, 255, 255, 0.035) 14px 17px,
      transparent 18px 33px
    ),
    linear-gradient(#bfa598, #d3bbae 100px, #d1b9ab);
  box-shadow: inset 0 16px 25px rgba(79, 50, 32, 0.12) !important;
}

.bookshelf::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 22px;
  background: var(--wood);
}

.bookshelf .cards-grid {
  position: relative;
  --shelf-book-height: clamp(180px, calc(28vw - 55px), 330px);
  display: block;
  padding: 32px 112px 0 32px;
  margin: 0 auto -14px;
}

.shelf-books-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 238px));
  gap: clamp(84px, 7vw, 118px);
  justify-content: center;
  align-items: end;
  width: 100%;
}

/* 桌面端拆掉两本配对包裹盒，让 4 本书直接汇入 4 列网格；窄屏切回独立 2 列层。 */
.shelf-pair,
.shelf-pair-books {
  display: contents;
}

.bookshelf .book-col {
  position: relative;
  width: 100%;
  min-width: 0;
  max-width: none;
  padding: 0 !important;
  margin: 0 !important;
}

.bookshelf .my-card,
.bookshelf .my-card:hover {
  background: transparent !important;
  box-shadow: none !important;
  transform: none;
  border-radius: 0;
  overflow: visible !important;
}

.bookshelf .my-card .book-preview {
  min-height: 0 !important;
  margin: 0 !important;
}

.bookshelf .my-card :deep(.book-3d-container) {
  height: var(--shelf-book-height) !important;
  align-items: flex-end;
  overflow: visible;
  background: transparent;
}

.bookshelf .my-card :deep(.book-3d-container.book-3d-home .book-3d-wrapper) {
  width: calc(var(--shelf-book-height) * 0.72) !important;
  max-width: 100%;
}

.shelf-board {
  position: relative;
  z-index: 1;
  height: 22px;
  background: var(--wood);
  border-top: 2px solid #f9eed9;
  box-shadow: 0 16px 22px rgba(89, 59, 39, 0.14);
}

.shelf-board--mobile {
  display: none;
}

.shelf-labels {
  position: relative;
  z-index: 20;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 20px;
  justify-content: center;
  align-items: center;
  width: 100%;
  padding: 6px 20px;
}

.shelf-label-slot {
  min-width: 0;
  width: 100%;
  transition: opacity 180ms cubic-bezier(0.23, 1, 0.32, 1);
}

.shelf-label-slot--exiting {
  opacity: 0;
  pointer-events: none;
}

.shelf-title-label {
  display: block;
  justify-self: center;
  width: 100%;
  max-width: 100%;
  padding: 1px 4px;
  border: 1px solid transparent;
  background: transparent;
  color: #5a402e;
  font-family: system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.5px;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.85);
  line-height: 17px;
  text-align: center;
  text-decoration: none;
  overflow: hidden;
}

.shelf-book-title {
  display: -webkit-box;
  line-clamp: 2;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  white-space: normal;
  overflow-wrap: anywhere;
}

.shelf-book-author {
  display: block;
  margin-top: 1px;
  font-size: 12px;
  font-weight: 500;
  line-height: 16px;
  letter-spacing: 0.5px;
  color: #705039;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shelf-title-label:focus-visible {
  background: #fff8e8;
  outline: 1px solid #c8a276;
  outline-offset: 1px;
}

.shelf-bracket {
  position: absolute;
  top: 100%;
  width: 64px;
  height: 52px;
  background:
    linear-gradient(#ac8874 0 13px, transparent 13px),
    linear-gradient(90deg, transparent 13px, #b99681 13px 51px, transparent 51px);
  border-radius: 0 0 4px 4px;
}

.shelf-bracket--left {
  left: 10%;
}

.shelf-bracket--right {
  right: 10%;
}

.shelf-bracket-orange {
  position: absolute;
  width: 15px;
  height: 20px;
  left: 50%;
  top: 25px;
  transform: translateX(-50%);
  overflow: hidden;
}

.shelf-display {
  width: 100%;
  min-width: 0;
  flex-shrink: 0;
}

.shelf-display .shelf-bookmark {
  position: absolute;
  z-index: 3;
  top: -60px;
  left: calc(100% + 10px);
  width: 76px;
  height: calc(var(--shelf-book-height) + 60px);
}

.shelf-display--editing .shelf-bookmark,
.shelf-display--editing .shelf-title-label {
  cursor: pointer;
}

/* 无右侧竖排书签的紧凑书架模式（如首页 1152px 推荐书架卡）：桌面端四列等分铺排并将书名作者直接落在木板之上。 */
.shelf-display--no-bookmarks .shelf-bookmark {
  display: none;
}

@media (min-width: 761px) {
  .shelf-display--no-bookmarks .bookshelf .cards-grid {
    /* 1152px 卡片内四列无书签书架：按原型图大封面比例铺满列宽（最大单本高 350px、宽约 252px）。 */
    --shelf-book-height: clamp(200px, calc(34.7vw - 64px), 350px);
    padding: 26px 28px 0;
  }

  .shelf-display--no-bookmarks .shelf-books-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 26px;
  }

  .shelf-display--no-bookmarks .shelf-board--desktop-labeled {
    display: flex;
    align-items: center;
    min-height: 60px;
    height: auto;
  }

  .shelf-labels--desktop {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px 26px;
    padding: 10px 28px 12px;
  }

  .shelf-labels--desktop .shelf-book-title {
    display: block;
    font-size: 14px;
    line-height: 20px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .shelf-labels--desktop .shelf-book-author {
    margin-top: 2px;
    font-size: 12px;
    line-height: 17px;
  }
}

@media (max-width: 760px) {
  .shelf-display .bookshelf {
    padding-top: var(--shelf-header-height, 22px) !important;
    padding-bottom: 48px !important;
  }

  .shelf-display .bookshelf::before {
    height: var(--shelf-header-height, 22px);
  }

  .shelf-display--mobile-tabs .bookshelf {
    padding-top: var(--shelf-header-height, 44px) !important;
  }

  .shelf-display--mobile-tabs .bookshelf::before {
    height: var(--shelf-header-height, 44px);
  }

  .shelf-display .shelf-group--loading-desktop-only {
    display: none;
  }

  .shelf-display .bookshelf .cards-grid {
    --shelf-book-height: clamp(160px, calc(70vw - 36px), 320px);
    padding: 0;
    margin: 0;
  }

  .shelf-display .shelf-books-grid,
  .shelf-display .shelf-pair {
    display: block;
  }

  .shelf-display .shelf-pair-books {
    position: relative;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 20px;
    align-items: end;
    width: 100%;
    padding: 26px 20px 0;
    margin: 0 auto -14px;
  }

  .shelf-display .shelf-board--desktop,
  .shelf-display .shelf-bookmark {
    display: none;
  }

  .shelf-display .shelf-board--mobile {
    display: flex;
    align-items: center;
    min-height: 54px;
    height: auto;
  }
}

/* Safari 3D 兼容规则仅限书架展示容器，避免影响详情、推荐等复用书体。 */
.safari-book3d-workaround :deep(.book-3d-home .book-body) {
  transform: translateZ(0);
}

:global(.v-overlay__content.shelf-work-tooltip) {
  background: #fffaf2;
  color: #705247;
  border: 1px solid #e7d4bc;
  border-radius: 8px;
  padding: 12px 16px;
  box-shadow: 0 5px 18px rgba(78, 53, 35, 0.15);
  font-size: 13px;
  line-height: 1.8;
}

:global(.shelf-work-tooltip .shelf-tooltip-title) {
  font-weight: 700;
  font-size: 15px;
  line-height: 1.5;
  margin-bottom: 4px;
  overflow-wrap: anywhere;
}
</style>

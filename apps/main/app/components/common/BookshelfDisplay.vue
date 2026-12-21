<script setup lang="ts">
import { NuxtLink } from '#components';
import type { UserShelfWork } from '@moelian/contracts/user';
import { resolveWorkDetailPath } from '~/lib/shelf/format';

type BookshelfWorkCard = Omit<UserShelfWork, 'lastChapterPublishedAt'>;

interface ShelfRow {
  key: string;
  startIndex: number;
  items: Array<BookshelfWorkCard | null>;
}

const props = defineProps<{
  works: Array<BookshelfWorkCard>;
  loading?: boolean;
  mobile?: boolean;
  editing?: boolean;
  selectedIds?: Set<number>;
}>();

const emit = defineEmits<{
  'select:toggle': [workId: number];
}>();

const slots = defineSlots<{
  default?(): unknown;
  bookOverlay?(slotProps: { work: BookshelfWorkCard; index: number }): unknown;
  tooltip?(slotProps: { work: BookshelfWorkCard; index: number }): unknown;
  labelSubtext?(slotProps: { work: BookshelfWorkCard; index: number }): unknown;
}>();

const safariBook3dWorkaround = useSafariBook3dWorkaround();
const { themeConfig } = useSiteTheme();

const shelves = computed<Array<ShelfRow>>(() => {
  const columns = props.mobile ? 2 : 4;
  if (props.loading) {
    return Array.from({ length: 2 }, (_, rowIndex) => ({
      key: `loading-row-${rowIndex}`,
      startIndex: rowIndex * columns,
      items: Array<null>(columns).fill(null),
    }));
  }
  const rows: Array<ShelfRow> = [];
  for (let i = 0; i < props.works.length; i += columns) {
    const items = props.works.slice(i, i + columns);
    rows.push({
      key: items.map((work) => work.id).join('-') || `row-${i}`,
      startIndex: i,
      items,
    });
  }
  return rows;
});

const handleEditItemClick = (workId: number) => {
  if (!props.editing) return;
  emit('select:toggle', workId);
};
</script>

<template>
  <div
    class="shelf-display"
    :aria-busy="props.loading"
    :class="{
      'shelf-page--mobile': props.mobile,
      'shelf-display--mobile-tabs': props.mobile && Boolean(slots.default),
      'shelf-display--editing': props.editing,
      'safari-book3d-workaround': safariBook3dWorkaround,
    }"
  >
    <VCard class="mx-auto my-card-container bookshelf" flat>
      <slot />

      <template v-for="shelf in shelves" :key="shelf.key">
        <VRow density="compact" class="cards-grid" no-gutters>
          <div class="shelf-books-grid">
            <VCol
              v-for="(card, cardIndex) in shelf.items"
              :key="card?.id ?? `placeholder-${cardIndex}`"
              class="mb-4 book-col"
              cols="12"
              sm="6"
              md="3"
              lg="3"
              xl="3"
            >
              <VCard ripple class="my-card">
                <div class="book-preview">
                  <Book3D
                    homepage
                    :cover-url="card?.coverUrl ?? null"
                    :loading="props.loading || !card"
                    :title="card?.title ?? ''"
                    :author="card?.author ?? ''"
                    :spine-width="50"
                    :width="260"
                    :height="400"
                    :show-title="false"
                    :to="card && !props.editing ? resolveWorkDetailPath(card) : undefined"
                    :selectable="Boolean(card && props.editing)"
                    :selected="Boolean(card && props.editing && props.selectedIds?.has(card.id))"
                    @click="card && handleEditItemClick(card.id)"
                  >
                    <template v-if="card && slots.bookOverlay" #overlay>
                      <slot name="bookOverlay" :work="card" :index="shelf.startIndex + cardIndex" />
                    </template>
                  </Book3D>
                </div>

                <VTooltip
                  v-if="card && !props.mobile && !props.editing"
                  activator="parent"
                  location="bottom"
                  :open-delay="0"
                  :close-delay="0"
                  transition="fade-transition"
                  :max-width="320"
                  content-class="shelf-work-tooltip"
                >
                  <slot name="tooltip" :work="card" :index="shelf.startIndex + cardIndex">
                    <div class="shelf-tooltip-title">{{ card.title }}</div>
                    <div>作者：{{ card.author || '未知' }}</div>
                    <div>
                      {{ card.serialStatus === 'Serializing' ? '连载中' : '已完结' }}
                      · {{ card.publishedChapterCount }} 章
                    </div>
                  </slot>
                </VTooltip>
              </VCard>
              <ShelfBookmark
                v-if="!props.mobile"
                class="shelf-bookmark"
                :to="card && !props.editing ? resolveWorkDetailPath(card) : undefined"
                :artwork-key="card ? resolveWorkDetailPath(card) : undefined"
                :title="card?.title ?? ''"
                :author="card?.author"
                @click="card && handleEditItemClick(card.id)"
              />
            </VCol>
          </div>
        </VRow>
        <div class="shelf-board">
          <div v-if="!props.loading" class="shelf-labels">
            <component
              :is="props.editing ? 'span' : NuxtLink"
              v-for="(card, cardIndex) in shelf.items"
              :key="card?.id ?? `placeholder-${cardIndex}`"
              :to="card && !props.editing ? resolveWorkDetailPath(card) : undefined"
              :aria-hidden="props.editing ? 'true' : undefined"
              class="shelf-title-label"
              :title="card ? `${card.title} · ${card.author || '未知作者'}` : ''"
              @click="card && handleEditItemClick(card.id)"
            >
              <span class="shelf-book-title">{{ card?.title ?? '' }}</span>
              <span class="shelf-book-author">
                <slot
                  v-if="card"
                  name="labelSubtext"
                  :work="card"
                  :index="shelf.startIndex + cardIndex"
                >
                  {{ card.author || '未知作者' }}
                </slot>
              </span>
            </component>
          </div>

          <div
            v-for="side in ['left', 'right']"
            :key="side"
            class="shelf-bracket"
            aria-hidden="true"
            :class="`shelf-bracket--${side}`"
          >
            <img class="shelf-bracket-orange" :src="themeConfig.orangeLogo" alt="" />
          </div>
        </div>
      </template>
    </VCard>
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
  --decoration-width: clamp(100px, 13vw, 190px);
  --shelf-book-height: clamp(180px, calc(28vw - 55px), 330px);
  display: block;
  padding: 32px 40px 0 calc(var(--decoration-width) + 24px);
  margin: 0 auto -14px;
}

.shelf-books-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 238px));
  gap: clamp(14px, 2.4vw, 34px);
  justify-content: center;
  align-items: end;
  width: 100%;
}

.bookshelf .book-col {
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

.shelf-labels {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 20;
  --decoration-width: clamp(100px, 13vw, 190px);
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 238px));
  gap: clamp(14px, 2.4vw, 34px);
  justify-content: center;
  align-items: center;
  height: 100%;
  padding: 0 40px 0 calc(var(--decoration-width) + 24px);
}

.shelf-title-label {
  display: block;
  justify-self: center;
  max-width: calc(100% - 16px);
  padding: 2px 16px;
  border: 1px solid transparent;
  background: transparent;
  color: #78563d;
  font-family: 'Songti SC', 'STSong', 'Noto Serif CJK SC', 'SimSun', serif;
  font-size: 16px;
  font-weight: 500;
  letter-spacing: 1.5px;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.85);
  line-height: 23px;
  text-align: center;
  text-decoration: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.shelf-book-title,
.shelf-book-author {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shelf-book-author {
  margin-top: 3px;
  font-size: 12px;
  line-height: 16px;
  letter-spacing: 0.5px;
  color: #a17d5d;
}

.shelf-title-label:hover,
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

@media (max-width: 960px) {
  .bookshelf .cards-grid {
    padding: 28px 24px 0 calc(var(--decoration-width) + 16px);
  }
  .shelf-labels {
    padding-inline: calc(var(--decoration-width) + 16px) 24px;
  }
}

.shelf-page--mobile .bookshelf {
  padding-top: var(--shelf-header-height, 22px) !important;
  padding-bottom: 48px !important;
}

.shelf-page--mobile .bookshelf::before {
  height: var(--shelf-header-height, 22px);
}

.shelf-display--mobile-tabs .bookshelf {
  padding-top: var(--shelf-header-height, 44px) !important;
}

.shelf-display--mobile-tabs .bookshelf::before {
  height: var(--shelf-header-height, 44px);
}

.shelf-page--mobile .bookshelf .cards-grid {
  --shelf-book-height: clamp(160px, calc(70vw - 36px), 320px);
  padding: 26px 20px 0;
}

.shelf-page--mobile .shelf-books-grid,
.shelf-page--mobile .shelf-labels {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
}

.shelf-page--mobile .shelf-labels {
  padding: 0 20px;
}

.shelf-page--mobile .shelf-board {
  height: 54px;
}

.shelf-page--mobile .shelf-title-label {
  width: 100%;
  max-width: 100%;
  padding: 1px 4px;
  font-family: system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-size: 13px;
  font-weight: 600;
  color: #5a402e;
  line-height: 17px;
  letter-spacing: 0.5px;
}

.shelf-page--mobile .shelf-book-title {
  display: -webkit-box;
  line-clamp: 2;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  white-space: normal;
  overflow-wrap: anywhere;
}

.shelf-page--mobile .shelf-book-author {
  font-size: 12px;
  font-weight: 500;
  color: #705039;
  line-height: 16px;
  margin-top: 1px;
}

.shelf-page--mobile .shelf-bracket {
  display: none;
}

.shelf-page--mobile .shelf-title-label:hover {
  background: transparent;
  outline: none;
}

.shelf-display {
  width: 100%;
  min-width: 0;
  flex-shrink: 0;
}

.shelf-display:not(.shelf-page--mobile) .cards-grid {
  padding: 32px 112px 0 32px;
}

.shelf-display:not(.shelf-page--mobile) .shelf-books-grid {
  grid-template-columns: repeat(4, minmax(0, 238px));
  gap: clamp(84px, 7vw, 118px);
}

.shelf-display:not(.shelf-page--mobile) .book-col {
  position: relative;
}

.shelf-display:not(.shelf-page--mobile) .shelf-labels {
  display: none;
}

.shelf-display .shelf-bookmark {
  position: absolute;
  z-index: 3;
  top: -60px;
  left: calc(100% + 10px);
  width: 76px;
  height: calc(var(--shelf-book-height) + 60px);
}

.cards-grid:first-of-type .shelf-bookmark {
  top: -51px;
  height: calc(var(--shelf-book-height) + 51px);
}

.shelf-display--editing .shelf-bookmark,
.shelf-display--editing .shelf-title-label {
  cursor: pointer;
}

@media (max-width: 760px) {
  .shelf-display .bookshelf {
    padding-top: var(--shelf-header-height, 22px) !important;
    padding-bottom: 48px !important;
  }

  .shelf-display .bookshelf::before {
    height: var(--shelf-header-height, 22px);
  }

  .shelf-display .bookshelf .cards-grid,
  .shelf-display:not(.shelf-page--mobile) .cards-grid {
    --shelf-book-height: clamp(160px, calc(70vw - 36px), 320px);
    padding: 26px 20px 0;
  }

  .shelf-display .shelf-books-grid,
  .shelf-display:not(.shelf-page--mobile) .shelf-books-grid,
  .shelf-display .shelf-labels {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 20px;
  }

  .shelf-display .shelf-labels {
    padding: 0 20px;
  }

  .shelf-display .shelf-board {
    height: 54px;
  }

  .shelf-display .shelf-bracket,
  .shelf-display .shelf-bookmark {
    display: none;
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

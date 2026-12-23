<script setup lang="ts">
import { NuxtLink } from '#components';
import type { UserHistoryItem } from '@moelian/contracts/user';
import defaultCover from '~/assets/images/default.webp';
import {
  formatHistoryPositionText,
  formatHistoryReadTime,
  groupHistoryBySiteDay,
  resolveContinueReadPath,
  resolveHistoryMeterPercent,
  resolveWorkDetailPath,
} from '~/lib/shelf/format';

const props = withDefaults(
  defineProps<{
    items: Array<UserHistoryItem>;
    editing?: boolean;
    selectedIds?: Set<number>;
    loading?: boolean;
  }>(),
  {
    selectedIds: () => new Set<number>(),
  },
);

const emit = defineEmits<{
  'select:toggle': [workId: number];
}>();

const HISTORY_SKELETON_COUNT = 4;
const { themeConfig } = useSiteTheme();

const dayGroups = computed(() => groupHistoryBySiteDay(props.items));

const handleEditClick = (workId: number) => {
  if (!props.editing) return;
  emit('select:toggle', workId);
};

const handleCoverError = (event: Event) => {
  const target = event.target;
  if (target instanceof HTMLImageElement && !target.src.endsWith(defaultCover)) {
    target.src = defaultCover;
  }
};
</script>

<template>
  <div
    v-if="props.loading"
    class="history-groups"
    role="status"
    aria-busy="true"
    aria-label="正在加载阅读历史"
  >
    <section class="history-paper" aria-hidden="true">
      <div class="history-bar">
        <span class="history-skeleton-day moelian-skeleton" />
        <span class="history-skeleton-count moelian-skeleton" />
      </div>
      <div v-for="slot in HISTORY_SKELETON_COUNT" :key="slot" class="history-row">
        <div class="history-thumb">
          <span class="history-cover moelian-skeleton" />
        </div>
        <div class="history-meta">
          <span class="history-skeleton-line history-skeleton-line--title moelian-skeleton" />
          <span class="history-skeleton-line history-skeleton-line--author moelian-skeleton" />
          <span class="history-skeleton-line history-skeleton-line--pos moelian-skeleton" />
          <span class="history-skeleton-meter moelian-skeleton" />
          <span class="history-skeleton-line history-skeleton-line--when moelian-skeleton" />
        </div>
        <span class="history-skeleton-action moelian-skeleton" />
      </div>
    </section>
  </div>

  <div v-else class="history-groups">
    <section v-for="group in dayGroups" :key="group.dateKey" class="history-paper">
      <div class="history-bar">
        <h2 class="history-day-title">
          <img :src="themeConfig.orangeLogo" alt="" class="history-orange" aria-hidden="true" />
          {{ group.label }}
        </h2>
        <span class="history-day-count">{{ group.items.length }} 部</span>
      </div>

      <article
        v-for="item in group.items"
        :key="item.work.id"
        class="history-row"
        :class="{ 'history-row--selected': editing && selectedIds.has(item.work.id) }"
      >
        <button
          v-if="editing"
          type="button"
          class="history-pick-btn"
          :aria-label="`选择${item.work.title}`"
          :aria-pressed="selectedIds.has(item.work.id)"
          @click="emit('select:toggle', item.work.id)"
        >
          <span
            class="history-check"
            :class="{ 'history-check--checked': selectedIds.has(item.work.id) }"
          >
            <VIcon v-if="selectedIds.has(item.work.id)" icon="mdi:check" size="14" />
          </span>
        </button>

        <component
          :is="editing ? 'button' : NuxtLink"
          :type="editing ? 'button' : undefined"
          :to="editing ? undefined : resolveWorkDetailPath(item.work)"
          class="history-thumb"
          :aria-label="`${item.work.title}详情`"
          @click="handleEditClick(item.work.id)"
        >
          <span class="history-cover">
            <img
              :src="item.work.coverUrl || defaultCover"
              :alt="item.work.title"
              class="history-cover-img"
              loading="lazy"
              @error="handleCoverError"
            />
            <span
              class="history-type-tag"
              :class="
                item.work.contentType === 'Manga'
                  ? 'history-type-tag--manga'
                  : 'history-type-tag--novel'
              "
            >
              {{ item.work.contentType === 'Manga' ? '漫画' : '小说' }}
            </span>
          </span>
        </component>

        <div class="history-meta">
          <component
            :is="editing ? 'button' : NuxtLink"
            :type="editing ? 'button' : undefined"
            :to="editing ? undefined : resolveWorkDetailPath(item.work)"
            class="history-work-title"
            @click="handleEditClick(item.work.id)"
          >
            {{ item.work.title }}
          </component>

          <div class="history-author">{{ item.work.author || '未知作者' }}</div>

          <div class="history-pos">
            {{ formatHistoryPositionText(item.work, item.readingProgress) }}
          </div>

          <div v-if="item.readingProgress.chapterAvailable" class="history-meter">
            <i :style="{ width: `${resolveHistoryMeterPercent(item.readingProgress)}%` }" />
          </div>

          <div class="history-when">
            {{ formatHistoryReadTime(item.readingProgress.lastReadAt) }} 阅读
          </div>
        </div>

        <NuxtLink
          v-if="!editing"
          :to="resolveContinueReadPath(item.work, item.readingProgress)"
          class="history-continue-btn"
        >
          <span>{{ item.readingProgress.chapterAvailable ? '续看' : '目录' }}</span>
          <VIcon icon="mdi:chevron-right" size="18" aria-hidden="true" />
        </NuxtLink>
      </article>
    </section>
  </div>
</template>

<style scoped>
.history-groups {
  max-width: 1164px;
  width: calc(100% - 56px);
  margin: 0 auto;
  padding-bottom: 20px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.history-paper {
  background: #fffdf8;
  border: 1px solid #ece3d5;
  border-radius: 16px;
  box-shadow: 0 3px 16px rgb(111 81 55 / 5%);
}

.history-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 15px 22px 13px;
  border-bottom: 1px solid #eee6da;
}

.history-day-title {
  margin: 0;
  font-family: 'Songti SC', 'SimSun', serif;
  font-size: 18px;
  font-weight: 600;
  color: #765b46;
  display: flex;
  align-items: center;
  gap: 7px;
}

.history-orange {
  width: 18px;
  height: 24px;
  object-fit: contain;
}

.history-day-count {
  font-size: 13px;
  color: #917866;
}

.history-row {
  display: flex;
  align-items: center;
  gap: 18px;
  margin: 0 22px;
  padding: 20px 0;
  position: relative;
}

.history-row + .history-row {
  border-top: 1px dashed #e2d2c0;
}

.history-pick-btn {
  flex: none;
  padding: 6px 2px 6px 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.history-check {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 1.5px solid #d3bfaa;
  background: #fffdf6;
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.history-check--checked {
  background: #c5725e;
  border-color: #c5725e;
}

.history-thumb {
  flex: none;
  width: 88px;
  padding: 0;
  border: 0;
  background: transparent;
  text-decoration: none;
  cursor: pointer;
}

.history-cover {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 0.71;
  border-radius: 5px;
  overflow: hidden;
  background: #ecdcc7;
  box-shadow:
    3px 3px 0 #fffaf2,
    6px 6px 0 #e8ded9,
    7px 8px 14px rgb(87 59 50 / 20%);
}

.history-cover-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.history-type-tag {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 2;
  padding: 2px 7px;
  border-radius: 0 0 7px 0;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
  color: #fff;
  pointer-events: none;
}

.history-type-tag--manga {
  background: rgb(196 105 90 / 92%);
}

.history-type-tag--novel {
  background: rgb(125 142 112 / 92%);
}

.history-meta {
  flex: 1;
  min-width: 0;
  line-height: 1.5;
}

.history-work-title {
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
  text-decoration: none;
  font-size: 16px;
  font-weight: 600;
  color: #503a30;
  cursor: pointer;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.history-work-title:hover {
  color: #ab6254;
}

.history-author {
  font-size: 13px;
  color: #917866;
  margin-top: 4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.history-pos {
  font-size: 13px;
  color: #84614b;
  margin-top: 6px;
}

.history-meter {
  height: 4px;
  border-radius: 4px;
  background: #f0e6d9;
  overflow: hidden;
  margin-top: 7px;
  max-width: 180px;
}

.history-meter i {
  display: block;
  height: 100%;
  background: #df956d;
  border-radius: inherit;
}

.history-when {
  font-size: 12px;
  color: #917866;
  margin-top: 6px;
}

.history-continue-btn {
  flex: none;
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 8px 16px 8px 20px;
  border: 1px solid #e0d0bd;
  border-radius: 22px;
  background: transparent;
  color: #8f4f3c;
  font-size: 15px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition:
    color 150ms ease,
    border-color 150ms ease;
}

.history-continue-btn:hover {
  color: #a65038;
  border-color: #c89b7e;
}

.history-cover.moelian-skeleton {
  background: var(--moelian-skeleton-base);
}

.history-skeleton-day {
  display: block;
  width: 78px;
  height: 22px;
  border-radius: 6px;
}

.history-skeleton-count {
  display: block;
  width: 40px;
  height: 16px;
  border-radius: 6px;
}

.history-skeleton-line {
  display: block;
  border-radius: 6px;
}

.history-skeleton-line--title {
  width: min(56%, 240px);
  height: 20px;
}

.history-skeleton-line--author {
  width: min(32%, 120px);
  height: 14px;
  margin-top: 8px;
}

.history-skeleton-line--pos {
  width: min(44%, 176px);
  height: 14px;
  margin-top: 8px;
}

.history-skeleton-meter {
  display: block;
  width: min(100%, 180px);
  height: 4px;
  border-radius: 4px;
  margin-top: 8px;
}

.history-skeleton-line--when {
  width: 84px;
  height: 12px;
  margin-top: 8px;
}

.history-skeleton-action {
  flex: none;
  align-self: center;
  width: 76px;
  height: 38px;
  border-radius: 22px;
}

@media (max-width: 760px) {
  .history-groups {
    width: calc(100% - 28px);
    gap: 14px;
  }
  .history-bar {
    padding: 13px 16px 11px;
  }
  .history-row {
    margin: 0 16px;
    padding: 16px 0;
    gap: 12px;
  }
  .history-thumb {
    width: 74px;
  }
  .history-continue-btn {
    padding: 7px 14px 7px 18px;
    font-size: 14px;
  }
  .history-skeleton-action {
    width: 68px;
    height: 34px;
  }
}
</style>

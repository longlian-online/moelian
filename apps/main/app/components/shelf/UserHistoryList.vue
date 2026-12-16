<script setup lang="ts">
import type { UserHistoryItem } from '@moelian/contracts/user';
import {
  formatHistoryPositionText,
  formatHistoryReadTime,
  groupHistoryBySiteDay,
  resolveContinueReadPath,
  resolveHistoryMeterPercent,
  resolveWorkDetailPath,
  resolveWorkRoutePrefix,
} from '~/lib/shelf/format';

const props = defineProps<{
  items: Array<UserHistoryItem>;
  editing: boolean;
  selectedIds: Set<number>;
}>();

const emit = defineEmits<{
  'select:toggle': [workId: number];
}>();

const router = useRouter();
const { seedFromCloudProgress } = useReadingProgress();

const dayGroups = computed(() => groupHistoryBySiteDay(props.items));

const handleWorkClick = (item: UserHistoryItem) => {
  if (props.editing) {
    emit('select:toggle', item.work.id);
    return;
  }
  void router.push(resolveWorkDetailPath(item.work));
};

const handleContinueRead = (item: UserHistoryItem) => {
  seedFromCloudProgress(
    item.work.id,
    resolveWorkRoutePrefix(item.work.contentType),
    item.readingProgress,
  );
  void router.push(resolveContinueReadPath(item.work, item.readingProgress));
};

const handleCoverError = (event: Event) => {
  const target = event.target;
  if (target instanceof HTMLImageElement && !target.src.endsWith(publicAssets.defaultCover)) {
    target.src = publicAssets.defaultCover;
  }
};
</script>

<template>
  <div class="history-groups">
    <section v-for="group in dayGroups" :key="group.dateKey" class="history-paper">
      <div class="history-bar">
        <h2 class="history-day-title">
          <img :src="publicAssets.orangeLogo" alt="" class="history-orange" aria-hidden="true" />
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
          type="button"
          class="history-thumb"
          :aria-label="`${item.work.title}详情`"
          @click="handleWorkClick(item)"
        >
          <span class="history-cover">
            <img
              :src="item.work.coverUrl || publicAssets.defaultCover"
              :alt="item.work.title"
              class="history-cover-img"
              loading="lazy"
              @error="handleCoverError"
            />
          </span>
        </button>

        <div class="history-meta">
          <button type="button" class="history-work-title" @click="handleWorkClick(item)">
            {{ item.work.title }}
          </button>

          <div class="history-by">
            <span class="history-type">{{
              item.work.contentType === 'Manga' ? '漫画' : '小说'
            }}</span>
            <span>{{ item.work.author || '未知作者' }}</span>
            <span v-if="item.inShelf" class="history-shelf-pill">已在书架</span>
          </div>

          <div class="history-pos">
            读至 {{ formatHistoryPositionText(item.work, item.readingProgress) }}
          </div>

          <div v-if="item.readingProgress.chapterAvailable" class="history-meter">
            <i :style="{ width: `${resolveHistoryMeterPercent(item.readingProgress)}%` }" />
          </div>

          <div class="history-foot">
            <span class="history-when">
              {{ formatHistoryReadTime(item.readingProgress.lastReadAt) }} 阅读
            </span>
            <button
              v-if="!editing"
              type="button"
              class="history-continue-btn"
              @click="handleContinueRead(item)"
            >
              <span>{{ item.readingProgress.chapterAvailable ? '继续阅读' : '查看目录' }}</span>
              <v-icon icon="mdi-chevron-right" size="16" aria-hidden="true" />
            </button>
          </div>
        </div>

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
            <v-icon v-if="selectedIds.has(item.work.id)" icon="mdi-check" size="14" />
          </span>
        </button>
      </article>
    </section>
  </div>
</template>

<style scoped>
.history-groups {
  max-width: 1164px;
  width: calc(100% - 56px);
  margin: 0 auto;
  padding-bottom: 32px;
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

.history-thumb {
  flex: none;
  width: 88px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.history-cover {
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

.history-by {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13px;
  color: #917866;
  margin-top: 5px;
}

.history-type {
  border-right: 1px solid #dccbbb;
  padding-right: 8px;
}

.history-shelf-pill {
  padding: 0 7px;
  border-radius: 999px;
  background: #f6e6df;
  color: #a24d37;
  font-size: 11px;
  font-weight: 600;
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

.history-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 8px;
}

.history-when {
  font-size: 13px;
  color: #917866;
}

.history-continue-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 5px 12px 5px 14px;
  border: 0;
  border-radius: 18px;
  background: #f7e7dd;
  color: #a65038;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.history-continue-btn:hover {
  background: #f2d9cb;
}

.history-pick-btn {
  flex: none;
  padding: 8px;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.history-check {
  width: 23px;
  height: 23px;
  border-radius: 50%;
  border: 1.5px solid #d3bfaa;
  background: #fffdf6;
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.history-check--checked {
  background: #c5725e;
  border-color: #c5725e;
}

@media (max-width: 680px) {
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
    gap: 14px;
  }
  .history-thumb {
    width: 74px;
  }
}
</style>

<script setup lang="ts">
import type { UserShelfItem } from '@moelian/contracts/user';
import { formatShelfProgressSubtext } from '~/lib/shelf/format';

const props = defineProps<{
  items: Array<UserShelfItem>;
  editing: boolean;
  selectedIds: Set<number>;
  compact: boolean;
}>();

const emit = defineEmits<{
  'select:toggle': [workId: number];
}>();

const works = computed(() => props.items.map((item) => item.work));

const itemAt = (index: number): UserShelfItem | undefined => props.items[index];

const resolveProgressSubtext = (index: number, fallbackAuthor: string): string => {
  const item = itemAt(index);
  return item ? formatShelfProgressSubtext(item) : fallbackAuthor || '未知作者';
};
</script>

<template>
  <BookshelfDisplay
    :works
    :mobile="compact"
    :editing
    :selected-ids
    @select:toggle="emit('select:toggle', $event)"
  >
    <template #bookOverlay="{ work, index }">
      <span
        v-if="editing"
        class="shelf-check"
        :class="{ 'shelf-check--checked': selectedIds.has(work.id) }"
        aria-hidden="true"
      >
        <v-icon v-if="selectedIds.has(work.id)" icon="mdi-check" size="15" />
      </span>
      <span v-else-if="!itemAt(index)?.readingProgress" class="shelf-unread-badge"> 未读 </span>
      <span v-else-if="itemAt(index)?.hasNewChapter" class="shelf-update-badge">
        <span class="shelf-update-dot" aria-hidden="true" />
        更新
      </span>
      <span
        v-if="editing && selectedIds.has(work.id)"
        class="shelf-selected-ring"
        aria-hidden="true"
      />
    </template>

    <template #tooltip="{ work, index }">
      <div class="shelf-tooltip-title">{{ work.title }}</div>
      <div>作者：{{ work.author || '未知' }}</div>
      <div>
        {{ work.serialStatus === 'Serializing' ? '连载中' : '已完结' }}
        · {{ resolveProgressSubtext(index, work.author) }}
      </div>
      <div v-if="itemAt(index)?.hasNewChapter" class="shelf-tooltip-update">有新章节更新</div>
    </template>

    <template #labelSubtext="{ work, index }">
      {{ resolveProgressSubtext(index, work.author) }}
    </template>
  </BookshelfDisplay>
</template>

<style scoped>
.shelf-unread-badge,
.shelf-update-badge {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 4;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  color: #fff;
  padding: 3px 9px;
  border-radius: 0 0 8px 0;
  pointer-events: none;
}

.shelf-unread-badge {
  background: #c66961;
}

.shelf-update-badge {
  background: #d94c4c;
  box-shadow: 0 2px 6px rgb(163 45 45 / 26%);
}

.shelf-update-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #fff6d6;
}

.shelf-check {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 5;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid #d3bfaa;
  background: rgb(255 253 246 / 94%);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 6px rgb(79 50 32 / 20%);
  pointer-events: none;
}

.shelf-check--checked {
  background: #c5725e;
  border-color: #fff;
}

.shelf-selected-ring {
  position: absolute;
  inset: 0;
  z-index: 4;
  border: 3px solid #c5725e;
  background: rgb(197 114 94 / 12%);
  pointer-events: none;
}

:global(.shelf-work-tooltip .shelf-tooltip-update) {
  margin-top: 2px;
  color: #c74242;
  font-weight: 600;
}
</style>

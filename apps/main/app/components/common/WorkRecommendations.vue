<script setup lang="ts">
import type { AnalyticsSourceSlot, PublicWorkSummary } from '@moelian/contracts/public';

const props = withDefaults(
  defineProps<{
    works: Array<PublicWorkSummary>;
    contentType: 'manga' | 'novel';
    title: string;
    heading?: string;
    hideMore?: boolean;
    showType?: boolean;
    mobile?: boolean;
    pending: boolean;
    error: unknown;
    sourceSlot: AnalyticsSourceSlot;
    fromWorkId?: number;
  }>(),
  {
    heading: '大家都在看',
    fromWorkId: undefined,
  },
);
const emit = defineEmits<{ retry: [] }>();
const handleCardSelect = (workId: number, position: number) => {
  trackWorkCardClick({
    workId,
    sourceSlot: props.sourceSlot,
    position,
    fromWorkId: props.fromWorkId,
    deviceType: resolveDeviceType(props.mobile),
  });
};
</script>

<template>
  <aside
    class="detail-right-panel"
    :class="{ 'recommendations--mobile': mobile }"
    :aria-label="title"
  >
    <div class="detail-recommend-card recommendation-paper">
      <div class="detail-recommend-header">
        <h2 class="detail-recommend-title">
          <img
            class="recommendation-orange"
            aria-hidden="true"
            :src="publicAssets.orangeLogo"
            alt=""
          />
          {{ props.heading }}
        </h2>
        <NuxtLink v-if="!hideMore" class="detail-recommend-more" :to="`/${contentType}`"
          >更多 ›</NuxtLink
        >
      </div>
      <div class="recommendation-list">
        <v-skeleton-loader
          v-if="pending"
          type="list-item-avatar-three-line, list-item-avatar-three-line"
        />
        <div v-else-if="error" class="recommendation-empty">
          <v-btn variant="text" @click="emit('retry')">重试加载推荐</v-btn>
        </div>
        <WorkPaperItem
          v-for="(card, index) in pending || error ? [] : works"
          :key="card.id"
          :work="card"
          :show-type
          @select="handleCardSelect(card.id, index)"
        />
        <p v-if="!pending && !error && !works.length" class="recommendation-empty">
          暂时没有更多推荐
        </p>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.detail-recommend-card {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.recommendation-paper {
  position: relative;
  height: auto;
  margin-top: 8px;
  background: #fffdf8;
  border: 1px solid #ebe2d6;
  border-radius: 3px 10px 10px 3px;
  box-shadow: 2px 5px 14px rgba(108, 82, 57, 0.06);
}

.recommendation-paper::before {
  content: '';
  position: absolute;
  top: -9px;
  left: 22px;
  width: 21px;
  height: 31px;
  background: #c3c6af;
  clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 80%, 0 100%);
}

.detail-recommend-header {
  padding: 30px 16px 14px;
  background: transparent;
  border-bottom: 1px solid #eee6da;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.detail-recommend-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: 'Songti SC', 'STSong', serif;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0;
  color: #765b46;
}

.recommendation-orange {
  width: 18px;
  height: 24px;
  flex-shrink: 0;
}

.detail-recommend-more {
  font-size: 11px !important;
  font-weight: 400 !important;
  text-decoration: none;
  white-space: nowrap;
  color: #a28b73 !important;
  text-transform: none !important;
  padding: 0 !important;
  min-width: auto !important;
}

.detail-recommend-more:hover {
  text-decoration: underline;
}

.recommendation-list {
  flex-grow: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  padding: 0 16px;
}

.recommendation-empty {
  padding: 24px 0;
  color: #aa927b;
  font-size: 13px;
}

.recommendations--mobile .recommendation-paper {
  margin-top: 0;
  min-width: 0;
  max-width: 100%;
}
</style>

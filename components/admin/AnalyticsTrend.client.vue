<script setup lang="ts">
import type { AnalyticsDay } from '#shared/dto/admin/analytics';

import AnalyticsMetricChart from './AnalyticsMetricChart.client.vue';

const props = defineProps<{ days: Array<AnalyticsDay>; showStay?: boolean }>();
defineOptions({ name: 'AnalyticsTrend' });
const countMetrics = [
  { title: '详情访问次数', value: 'detailViews', color: '#5268be' },
  { title: '章节阅读次数', value: 'chapterViews', color: '#30a69a' },
  { title: '章节读完次数', value: 'completions', color: '#df9a45' },
] as const;
const stayMetric = {
  title: '平均活跃停留（全站）',
  value: 'averageStayMs',
  color: '#ac70b5',
} as const;
const metrics = computed(() => (props.showStay ? [...countMetrics, stayMetric] : countMetrics));
</script>

<template>
  <div class="trend-grid">
    <section v-for="metric in metrics" :key="metric.value" class="trend-panel">
      <h3 class="text-title-small">{{ metric.title }}</h3>
      <AnalyticsMetricChart :days :metric />
    </section>
  </div>
</template>

<style scoped>
.trend-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 12px;
}
.trend-panel {
  min-width: 0;
  padding: 12px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 6px;
}
@media (max-width: 900px) {
  .trend-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

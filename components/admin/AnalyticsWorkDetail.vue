<script setup lang="ts">
import type { AnalyticsQuery, AnalyticsWorkDetail } from '#shared/dto/admin/analytics';

const props = defineProps<{ workId: number; query: AnalyticsQuery }>();
const { data, pending, error, refresh } = await useApiFetch<AnalyticsWorkDetail>(
  () => `/api/admin/analytics/${props.workId}`,
  { query: computed(() => props.query) },
);
const detail = computed(() => data.value?.data);
const headers = [
  { title: '章节序号', key: 'no' },
  { title: '章节', key: 'title' },
  { title: '阅读次数', key: 'chapterViews' },
  { title: '读完次数', key: 'completions' },
  { title: '阅读完成率', key: 'completionRate' },
  { title: '安利选段点击次数', key: 'quoteClicks' },
];
</script>

<template>
  <v-card-text>
    <v-progress-linear v-if="pending" indeterminate aria-label="正在加载作品统计" />
    <p v-if="pending" class="py-6">正在加载作品统计…</p>
    <v-alert v-else-if="error || !detail" type="error" variant="tonal"
      >作品统计加载失败，作品可能已删除或不符合当前筛选。<v-btn variant="text" @click="refresh()"
        >重试</v-btn
      ></v-alert
    >
    <template v-else>
      <h2 class="text-title-large">{{ detail.work.title }}</h2>
      <dl class="work-metrics">
        <div class="work-metric work-metric--blue">
          <dt>详情访问</dt>
          <dd>{{ detail.work.detailViews }} <span>次</span></dd>
        </div>
        <div class="work-metric work-metric--pink">
          <dt>章节阅读</dt>
          <dd>{{ detail.work.chapterViews }} <span>次</span></dd>
        </div>
        <div class="work-metric work-metric--purple">
          <dt>阅读完成率</dt>
          <dd><AnalyticsCompletionRate :value="detail.work.completionRate" /></dd>
        </div>
        <div class="work-metric work-metric--orange">
          <dt>分享入口点击</dt>
          <dd>{{ detail.work.shareClicks }} <span>次</span></dd>
        </div>
        <div v-if="detail.work.type === 'Novel'" class="work-metric work-metric--pink">
          <dt>安利选段点击</dt>
          <dd>{{ detail.work.quoteClicks }} <span>次</span></dd>
        </div>
      </dl>
      <v-alert
        v-if="
          !detail.trend.some(
            (day) =>
              day.detailViews ||
              day.chapterViews ||
              day.completions ||
              day.shareClicks ||
              day.quoteClicks,
          )
        "
        type="info"
        variant="tonal"
        class="my-3"
        >所选日期内暂无作品访问数据。</v-alert
      >
      <ClientOnly
        ><AnalyticsTrend :days="detail.trend" /><template #fallback
          ><p>正在加载趋势图…</p></template
        ></ClientOnly
      >
      <h3 class="text-title-medium mt-5">章节阅读统计</h3>
      <v-data-table
        :headers
        :items="detail.chapters"
        :items-per-page="10"
        no-data-text="该作品暂无章节"
        items-per-page-text="每页章节数"
      >
        <template #[`item.completionRate`]="{ item }">
          <AnalyticsCompletionRate :value="item.completionRate" />
        </template>
        <template #[`item.quoteClicks`]="{ item }">
          {{ detail.work.type === 'Novel' ? (item.quoteClicks ?? '—') : '—' }}
        </template>
      </v-data-table>
    </template>
  </v-card-text>
</template>

<style scoped>
.work-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  gap: 10px;
  margin: 12px 0 16px;
}
.work-metric {
  display: grid;
  align-content: center;
  gap: 4px;
  min-height: 76px;
  padding: 10px 14px;
  border-radius: 6px;
  background: rgba(var(--v-theme-on-surface), 0.05);
  border-inline-start: 3px solid var(--metric-accent);
}
.work-metric--blue {
  --metric-accent: #22a6d2;
}
.work-metric--pink {
  --metric-accent: #fc709a;
}
.work-metric--purple {
  --metric-accent: #a77ee9;
}
.work-metric--orange {
  --metric-accent: #ffad24;
}
.work-metric dt {
  font-size: 13px;
}
.work-metric dd {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}
.work-metric dd > span {
  font-size: 12px;
  font-weight: 400;
}
</style>

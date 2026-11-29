<script setup lang="ts">
import { beijingDayStart, DAY_MS, formatBeijingDate } from '#shared/beijingDate';
import { AnalyticsQuery } from '#shared/dto/admin/analytics';
import type { AnalyticsDashboard, AnalyticsWorkList } from '#shared/dto/admin/analytics';

defineOptions({ name: 'AdminDashboardPage' });
definePageMeta({ layout: 'admin' });
useHead({ title: '数据看板' });
const recent = (days: number) => {
  const end = formatBeijingDate(new Date());
  return {
    start: formatBeijingDate(new Date(beijingDayStart(end).getTime() - (days - 1) * DAY_MS)),
    end,
  };
};
const range = ref(recent(7));
const draft = reactive({ ...range.value });
const preset = ref('7');
const type = ref<'All' | 'Manga' | 'Novel'>('All');
const { $tip } = useNuxtApp();
const query = computed(() => ({
  ...range.value,
  type: type.value === 'All' ? undefined : type.value,
}));
const applyPreset = (value: string) => {
  preset.value = value;
  if (value !== 'custom') {
    range.value = recent(Number(value));
    Object.assign(draft, range.value);
  }
};
const applyDates = () => {
  preset.value = 'custom';
  const result = AnalyticsQuery.safeParse({
    ...draft,
    type: type.value === 'All' ? undefined : type.value,
  });
  if (!result.success) {
    $tip(result.error.issues[0]?.message ?? '日期无效', {
      color: 'error',
      icon: 'mdi-alert-circle',
    });
    return;
  }
  range.value = { start: result.data.start, end: result.data.end };
};
const page = ref(1);
const limit = ref(10);
const sortBy = ref<Array<{ key: string; order?: boolean | 'asc' | 'desc' }>>([
  { key: 'chapterViews', order: 'desc' },
]);
watch(
  [query, sortBy, limit],
  () => {
    page.value = 1;
  },
  { flush: 'sync' },
);
const { data, pending, status, error, refresh } = useApiFetch<AnalyticsDashboard>(
  '/api/admin/analytics',
  { query, lazy: true },
);
const worksQuery = computed(() => {
  const currentSort = sortBy.value[0];
  return {
    ...query.value,
    page: page.value,
    limit: limit.value,
    ...(currentSort?.key
      ? { sort: currentSort.key, order: currentSort.order === 'asc' ? 'asc' : 'desc' }
      : {}),
  };
});
const {
  data: worksData,
  pending: worksPending,
  error: worksError,
  refresh: refreshWorks,
} = useApiFetch<AnalyticsWorkList>('/api/admin/analytics/works', {
  query: worksQuery,
  lazy: true,
});
const dashboard = computed(() => data.value?.data);
const workItems = computed(() => worksData.value?.data?.items ?? []);
const worksTotal = computed(() => worksData.value?.data?.total ?? 0);
const refreshAll = () => Promise.all([refresh(), refreshWorks()]);
const selectedId = ref<number | null>(null);
watch(type, () => {
  selectedId.value = null;
});
const headers = [
  { title: '作品', key: 'title' },
  { title: '类型', key: 'type' },
  { title: '详情访问次数', key: 'detailViews' },
  { title: '章节阅读次数', key: 'chapterViews' },
  { title: '阅读完成率', key: 'completionRate' },
  { title: '分享入口点击次数', key: 'shareClicks' },
  { title: '安利选段点击次数', key: 'quoteClicks' },
];
const duration = (value: number | null) => {
  if (value === null) return '—';
  if (value < 60_000) return `${(value / 1000).toFixed(1)} 秒`;
  const totalSeconds = Math.round(value / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  return `${hours ? `${hours}h` : ''}${minutes}min${seconds}s`;
};
const cards = computed(() =>
  dashboard.value
    ? [
        {
          label: '作品详情访问次数',
          tone: 'blue',
          value: `${dashboard.value.overview.detailViews} 次`,
        },
        {
          label: '章节阅读次数',
          tone: 'pink',
          value: `${dashboard.value.overview.chapterViews} 次`,
        },
        {
          label: '章节读完次数',
          tone: 'purple',
          value: `${dashboard.value.overview.completions} 次`,
        },
        {
          label: '平均活跃停留时长（全站）',
          tone: 'orange',
          value: duration(dashboard.value.overview.averageStayMs),
        },
      ]
    : [],
);
const empty = computed(
  () =>
    dashboard.value &&
    !dashboard.value.trend.some(
      (day) =>
        day.detailViews ||
        day.chapterViews ||
        day.completions ||
        day.shareClicks ||
        day.quoteClicks,
    ),
);
</script>

<template>
  <v-container fluid class="dashboard pa-4 pa-md-6">
    <div class="d-flex flex-wrap align-center ga-2 mb-3">
      <h1 class="text-h5 font-weight-bold">数据看板</h1>
      <div class="filters dashboard-filters">
        <v-select
          :model-value="preset"
          :items="[
            { title: '最近 7 天', value: '7' },
            { title: '近 30 天', value: '30' },
            { title: '自定义日期', value: 'custom' },
          ]"
          label="日期范围"
          class="dashboard-date-range"
          density="compact"
          variant="outlined"
          hide-details
          @update:model-value="applyPreset"
        />
        <v-select
          v-model="type"
          :items="[
            { title: '全部作品', value: 'All' },
            { title: '漫画', value: 'Manga' },
            { title: '小说', value: 'Novel' },
          ]"
          label="作品类型"
          density="compact"
          variant="outlined"
          hide-details
        />
        <v-text-field
          v-model="draft.start"
          class="dashboard-date"
          type="date"
          label="开始日期（含）"
          density="compact"
          variant="outlined"
          hide-details
          @change="applyDates"
        />
        <v-text-field
          v-model="draft.end"
          class="dashboard-date"
          type="date"
          label="结束日期（含）"
          density="compact"
          variant="outlined"
          hide-details
          @change="applyDates"
        />
      </div>
      <v-btn
        class="ms-auto"
        variant="tonal"
        prepend-icon="mdi-refresh"
        :loading="pending || worksPending"
        @click="refreshAll()"
        >刷新数据</v-btn
      >
    </div>
    <v-progress-linear v-if="pending" indeterminate aria-label="正在加载看板" />
    <p v-if="(status === 'idle' || pending) && !dashboard" class="py-10 text-center" role="status">
      正在加载数据看板…
    </p>
    <v-alert v-else-if="error || !dashboard" type="error" variant="tonal"
      >数据加载失败，请检查网络或管理员权限。<v-btn variant="text" @click="refresh()"
        >重试</v-btn
      ></v-alert
    >
    <template v-else>
      <div class="metric-grid">
        <v-card
          v-for="card in cards"
          :key="card.label"
          class="metric-card"
          :class="`metric-card--${card.tone}`"
          elevation="0"
        >
          <p class="metric-label">{{ card.label }}</p>
          <p class="metric-value">
            {{ card.value }}
          </p>
        </v-card>
      </div>
      <v-alert v-if="empty" type="info" variant="tonal" class="mt-5"
        >所选日期和作品类型下暂无访问数据。</v-alert
      >
      <v-card variant="outlined" class="pa-4 mt-5"
        ><h2 class="text-h6">近期趋势</h2>
        <ClientOnly
          ><AnalyticsTrend :days="dashboard.trend" show-stay /><template #fallback
            ><p>正在加载趋势图…</p></template
          ></ClientOnly
        ></v-card
      >
      <v-card variant="outlined" class="mt-5">
        <v-card-title>作品排行</v-card-title
        ><v-card-subtitle>点击作品查看趋势与章节统计；点击列标题排序。</v-card-subtitle>
        <v-alert v-if="worksError" type="error" variant="tonal" class="ma-4"
          >排行数据加载失败，请重试。<v-btn variant="text" @click="refreshWorks()"
            >重试</v-btn
          ></v-alert
        >
        <v-data-table-server
          v-model:page="page"
          v-model:items-per-page="limit"
          v-model:sort-by="sortBy"
          :items-per-page-options="[10, 25, 50]"
          :items-length="worksTotal"
          :loading="worksPending"
          :headers
          :items="workItems"
          no-data-text="当前筛选下暂无作品"
          items-per-page-text="每页作品数"
        >
          <template #[`item.title`]="{ item }">
            <v-btn variant="text" class="work-link" @click="selectedId = item.id">
              <v-img
                class="work-cover"
                :src="item.coverUrl || publicAssets.defaultCover"
                alt=""
                width="32"
                height="44"
                cover
              >
                <template #error>
                  <v-img :src="publicAssets.defaultCover" alt="" width="32" height="44" cover />
                </template>
              </v-img>
              <span>{{ item.title }}</span>
            </v-btn>
          </template>
          <template #[`item.type`]="{ item }">{{
            item.type === 'Manga' ? '漫画' : '小说'
          }}</template>
          <template #[`item.completionRate`]="{ item }">
            <AnalyticsCompletionRate :value="item.completionRate" />
          </template>
          <template #[`item.quoteClicks`]="{ item }">
            {{ item.type === 'Novel' ? (item.quoteClicks ?? '—') : '—' }}
          </template>
        </v-data-table-server>
      </v-card>
    </template>
    <v-dialog
      :model-value="selectedId !== null"
      max-width="1100"
      scrollable
      @update:model-value="
        (value) => {
          if (!value) selectedId = null;
        }
      "
    >
      <v-card
        ><v-card-title class="d-flex align-center justify-space-between"
          >作品统计<v-btn
            icon="mdi-close"
            variant="text"
            aria-label="关闭作品统计"
            @click="selectedId = null"
        /></v-card-title>
        <AnalyticsWorkDetail
          v-if="selectedId !== null"
          :key="selectedId"
          :work-id="selectedId"
          :query
        />
      </v-card>
    </v-dialog>
  </v-container>
</template>

<style scoped>
.dashboard {
  max-width: 1600px;
}
.metric-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.metric-card {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  min-height: 94px;
  padding: 12px clamp(12px, 1.5vw, 20px);
  border-radius: 4px;
  color: #fff;
}
.metric-card--blue {
  background: linear-gradient(110deg, #22a6d2, #48cee7);
}
.metric-card--pink {
  background: #fc709a;
}
.metric-card--purple {
  background: #a77ee9;
}
.metric-card--orange {
  border-radius: 6px;
  background: #ffad24;
}
.metric-label {
  font-size: 14px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.metric-value {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.2;
  overflow-wrap: anywhere;
}
@media (max-width: 1199px) {
  .metric-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 599px) {
  .metric-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.dashboard-filters > :deep(.v-input) {
  flex: 0 0 128px;
  min-width: 128px;
}
.dashboard-filters > :deep(.dashboard-date-range) {
  flex-basis: 148px;
  min-width: 148px;
}
.dashboard-filters > :deep(.dashboard-date) {
  flex-basis: 156px;
  min-width: 156px;
}
.work-cover {
  flex: 0 0 32px;
  border-radius: 3px;
}
.work-link {
  padding: 4px 8px;
  max-width: 320px;
  height: auto;
  min-height: 36px;
  white-space: normal;
  text-align: left;
}
.work-link :deep(.v-btn__content) {
  gap: 8px;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>

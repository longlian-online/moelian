<script setup lang="ts">
import type { TagMatchMode } from '@moelian/contracts/common';
import { PublicTagIdParamsSchema } from '@moelian/contracts/public';
import type { PublicWorkListOutput } from '@moelian/contracts/public';

const route = useRoute();
const router = useRouter();
const publicApi = usePublicApi();
const parsedTagParams = computed(() => PublicTagIdParamsSchema.safeParse(route.params));
const validTagId = computed(() => parsedTagParams.value.success);
const routeTagId = computed<number | null>(() =>
  parsedTagParams.value.success ? parsedTagParams.value.data.tagId : null,
);
const clearFilters = () =>
  router.push({
    path: route.path,
    query: {
      ...route.query,
      tags: '',
      key: undefined,
      type: undefined,
      tagMatchMode: undefined,
    },
  });
const { isMobile } = useDevice();
const {
  data: tagData,
  status: tagStatus,
  error: tagError,
  refresh: refreshTags,
} = await useAsyncData('public-tags', () => publicApi.tags.listAll(), {
  lazy: true,
  immediate: validTagId.value,
});
const tagPending = computed(
  () => validTagId.value && (tagStatus.value === 'idle' || tagStatus.value === 'pending'),
);
const routeTag = computed(() =>
  routeTagId.value === null
    ? undefined
    : tagData.value?.find((item) => item.id === routeTagId.value),
);
const pageStatus = computed<200 | 404>(() => {
  if (!validTagId.value) return 404;
  if (
    route.query.tags === undefined &&
    !tagPending.value &&
    !tagError.value &&
    tagData.value !== undefined &&
    !routeTag.value
  ) {
    return 404;
  }
  return 200;
});
const requestEvent = useRequestEvent();
if (import.meta.server && requestEvent) {
  watch(pageStatus, (code) => setResponseStatus(requestEvent, code), { immediate: true });
}
const waitingForRouteTag = computed(
  () => validTagId.value && route.query.tags === undefined && !tagData.value,
);
const skipCategoryFetch = computed(() => pageStatus.value === 404 || waitingForRouteTag.value);
const selectedTags = computed(() => {
  if (route.query.tags !== undefined) {
    const raw = route.query.tags;
    return (Array.isArray(raw) ? raw : [raw]).filter((tag): tag is string => Boolean(tag));
  }
  return routeTag.value ? [routeTag.value.name] : [];
});
const filterListProps = { class: 'category-filter-list py-0', bgColor: '#fcf5e8' };
const typeOptions = [
  { title: '漫画&小说', value: 'all' },
  { title: '漫画', value: 'Manga' },
  { title: '小说', value: 'Novel' },
];
const selectedType = computed({
  get: () =>
    ['Manga', 'Novel'].includes(String(route.query.type)) ? String(route.query.type) : 'all',
  set: (value) => {
    void router.push({
      path: route.path,
      query: { ...route.query, type: value === 'all' ? undefined : value },
    });
  },
});
const tagOptions = computed(() => tagData.value?.map((tag) => tag.name) ?? []);
const tagSelection = computed({
  get: () => selectedTags.value,
  set: (value: Array<string> | null) => {
    void router.push({
      path: route.path,
      query: { ...route.query, tags: value?.length ? value : '' },
    });
  },
});
const matchModeOptions = [
  { title: '符合任一标签', value: 'ANY' as const },
  { title: '符合全部标签', value: 'ALL' as const },
];

const tagMatchMode = computed<TagMatchMode>({
  get: () => (route.query.tagMatchMode === 'ANY' ? 'ANY' : 'ALL'),
  set: (value) => {
    void router.push({
      path: route.path,
      query: { ...route.query, tagMatchMode: value },
    });
  },
});

const filterKey = computed(() =>
  JSON.stringify([
    skipCategoryFetch.value ? null : selectedTags.value,
    route.query.key,
    selectedType.value,
    tagMatchMode.value,
  ]),
);
const query = computed(() => ({
  page: 1,
  tags: selectedTags.value,
  key: String(route.query.key ?? ''),
  tagMatchMode: tagMatchMode.value,
  sortType: 'UPDATE' as const,
}));
const requestPage = async (page: number, signal?: AbortSignal): Promise<PublicWorkListOutput> => {
  const contentType =
    selectedType.value === 'Manga' || selectedType.value === 'Novel'
      ? selectedType.value
      : undefined;
  return fetchWorkPage(
    {
      ...query.value,
      page,
      contentType,
      sortType: 'UPDATE',
    },
    signal,
  );
};
// 首屏作为一个整体失败或成功，避免把半份分类结果当成完整结果。
const {
  data: firstPage,
  pending,
  status,
  error,
  refresh,
} = await useAsyncData(
  () => `category-works:${filterKey.value}`,
  (_, { signal }) =>
    skipCategoryFetch.value ? Promise.resolve({ total: 0, items: [] }) : requestPage(1, signal),
  { lazy: true, immediate: validTagId.value },
);
const loading = computed(
  () => pageStatus.value === 200 && (tagPending.value || pending.value || status.value === 'idle'),
);
const {
  works,
  revision: listRevision,
  loadMore,
} = useWorkPagination({
  firstPage,
  resetKey: filterKey,
  pending,
  requestPage,
});
const retryResults = async () => {
  if (tagError.value) await refreshTags();
  await refresh();
};
const analyticsContentTypeFilter = computed<'all' | 'manga' | 'novel'>(() =>
  selectedType.value === 'Manga' ? 'manga' : selectedType.value === 'Novel' ? 'novel' : 'all',
);
const categoryReady = computed(
  () =>
    pageStatus.value === 200 &&
    !loading.value &&
    !error.value &&
    !tagError.value &&
    firstPage.value !== undefined,
);
useListViewAnalytics(() => {
  if (!categoryReady.value || query.value.key.trim().length > 0) return undefined;
  return {
    listType: 'classify_tag',
    deviceType: resolveDeviceType(isMobile.value),
    ...(routeTagId.value !== null ? { tagId: routeTagId.value } : {}),
    tagCount: selectedTags.value.length,
    tagMatchMode: tagMatchMode.value,
    contentTypeFilter: analyticsContentTypeFilter.value,
  };
});
useSearchResultAnalytics(() => ({
  keyword: query.value.key,
  tab: analyticsContentTypeFilter.value,
  resultCount: firstPage.value?.total ?? 0,
  ready: categoryReady.value,
}));
useSeoMeta({
  robots: () =>
    pageStatus.value === 200 ? 'index, follow, max-image-preview:large' : 'noindex, follow',
  title: () =>
    pageStatus.value === 404
      ? `分类不存在 - ${siteMeta.name}`
      : `${selectedTags.value.join('、') || '全部作品'} - ${siteMeta.name}`,
  description: () => `浏览${selectedTags.value.join('、') || '全部'}相关的漫画与小说。`,
});
</script>

<template>
  <NotFoundState v-if="pageStatus === 404" @home="navigateTo('/classify')" />
  <div
    v-else
    class="category-results"
    :class="{
      'category-results--empty': loading || error || tagError || !works.length,
    }"
  >
    <div class="category-filters">
      <v-select
        v-model="selectedType"
        :items="typeOptions"
        label="内容类型"
        variant="outlined"
        density="compact"
        hide-details
        class="category-type-select"
        :list-props="filterListProps"
      />
      <v-select
        v-model="tagSelection"
        :items="tagOptions"
        label="标签筛选"
        placeholder="选择标签"
        persistent-placeholder
        multiple
        chips
        clearable
        variant="outlined"
        density="compact"
        hide-details
        class="category-tags-select"
        :list-props="filterListProps"
      >
        <template #selection="{ item, index }">
          <span v-if="index === 0" class="selected-tag">{{ item.title }}</span>
          <span v-if="index === 1" class="selected-tag-count">+{{ tagSelection.length - 1 }}</span>
        </template>
      </v-select>
      <v-select
        v-model="tagMatchMode"
        :items="matchModeOptions"
        label="标签匹配"
        variant="outlined"
        density="compact"
        hide-details
        class="category-mode-select"
        :list-props="filterListProps"
      />
    </div>
    <div v-if="loading" class="category-empty" role="status">
      <v-progress-circular indeterminate :size="28" :width="2" />
      <p>正在寻找相关作品…</p>
    </div>
    <NetworkErrorState
      v-else-if="error || tagError"
      :retrying="loading"
      @retry="retryResults"
      @home="navigateTo('/')"
    />
    <WorkInfiniteScroll
      v-else-if="works.length"
      :revision="listRevision"
      class="category-infinite"
      @load="loadMore"
    >
      <BookshelfDisplay :works :mobile="isMobile" source-slot="classify_tag" />
    </WorkInfiniteScroll>
    <div v-else class="category-empty" role="status">
      <img :src="publicAssets.logo" alt="moelian" class="category-empty-logo" />
      <h2>暂时没有找到相关作品</h2>
      <p>试试减少标签，或换个关键词吧。</p>
      <v-btn variant="text" color="primary" @click="clearFilters">查看全部作品</v-btn>
    </div>
  </div>
</template>

<style scoped>
.category-results {
  min-height: 100vh;
  background: #eef0e9;
}
.category-infinite {
  --work-status-color: #808773;
}
.category-empty {
  min-height: 60vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 40px 20px;
  text-align: center;
  color: #858575;
}
.category-empty-logo {
  width: 150px;
  max-width: 50%;
  margin-bottom: 8px;
  opacity: 0.8;
}
.category-empty h2 {
  font-family: 'Songti SC', 'SimSun', serif;
  font-size: 22px;
  font-weight: 500;
  color: #70594b;
}
.category-empty p {
  font-size: 13px;
}
.category-filters {
  display: flex;
  gap: 16px;
  padding: 20px 24px;
  max-width: 1000px;
  margin: 0 auto;
  align-items: center;
}
.category-type-select {
  flex: 0 0 190px;
}
.category-mode-select {
  flex: 0 0 180px;
}
.category-tags-select {
  flex: 1;
  min-width: 0;
}
.category-tags-select :deep(.v-field__input) {
  flex-wrap: nowrap;
  overflow: hidden;
}
.selected-tag {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.selected-tag-count {
  margin-left: 8px;
  flex-shrink: 0;
  font-size: 12px;
}
@media (max-width: 600px) {
  .category-filters {
    padding: 16px 12px;
    gap: 10px;
  }
  .category-type-select {
    flex-basis: 140px;
  }
  .category-mode-select {
    flex-basis: 130px;
  }
  .selected-tag {
    max-width: 80px;
  }
}
.category-results {
  position: relative;
}
.category-filters {
  position: absolute;
  top: 0;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2;
  width: 100%;
  height: 64px;
  padding: 10px 24px;
  margin: 0;
}
.category-results :deep(.bookshelf) {
  padding-top: 64px !important;
}
.category-results :deep(.bookshelf::before) {
  height: 64px;
}
.category-results--empty {
  padding-top: 64px;
}
.category-results--empty::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 64px;
  background:
    repeating-linear-gradient(
      1deg,
      transparent 0 3px,
      rgba(142, 104, 56, 0.055) 4px 5px,
      transparent 6px 11px
    ),
    linear-gradient(95deg, #eedec0, #f6e9cc 35%, #e9d8b7 75%, #f3e5c6);
}
:global(.category-filter-list.v-list) {
  color: #705039;
}
:global(.category-filter-list .v-list-item--active) {
  background-color: #f0e1c7;
  color: #60402d;
}
.category-filters :deep(.v-field) {
  color: #705039;
}
@media (max-width: 600px) {
  .category-filters {
    padding: 10px 12px;
  }
}
</style>

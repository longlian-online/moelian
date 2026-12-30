<script setup lang="ts">
import { splitClassificationTags } from '@moelian/contracts/common';
import { PublicTagIdParamsSchema } from '@moelian/contracts/public';
import type { PublicWorkListOutput } from '@moelian/contracts/public';
import type { FloatingFilterOption } from '~/components/common/FloatingFilterRow.vue';
import { formatClassifyTagHeading } from '~/lib/seo/metadata';
import { resolveTagCanonicalPath } from '~/lib/seo/url';

definePageMeta({
  layoutClass: 'classify-layout',
});

const ALL_OPTION_KEY = '__all__';
const TYPE_OPTIONS = [
  { label: '全部', value: 'all' },
  { label: '漫画', value: 'Manga' },
  { label: '小说', value: 'Novel' },
] as const;
type TypeFilterValue = (typeof TYPE_OPTIONS)[number]['value'];

const ENDING_SKELETON_WIDTHS = ['54px', '54px', '54px'] as const;
const GENRE_SKELETON_WIDTHS = [
  '56px',
  '70px',
  '62px',
  '76px',
  '58px',
  '68px',
  '64px',
  '74px',
] as const;

const route = useRoute();
const publicApi = usePublicApi();
const activeQuery = useHydratedRouteQuery();
const parsedTagParams = computed(() => PublicTagIdParamsSchema.safeParse(route.params));
const validTagId = computed(() => parsedTagParams.value.success);
const routeTagId = computed<number | null>(() =>
  parsedTagParams.value.success ? parsedTagParams.value.data.tagId : null,
);

const {
  data: tagData,
  status: tagStatus,
  error: tagError,
} = await usePublicTags({
  enabled: validTagId,
});
const tagPending = computed(
  () => validTagId.value && (tagStatus.value === 'idle' || tagStatus.value === 'pending'),
);
const routeTag = computed(() =>
  routeTagId.value === null
    ? undefined
    : tagData.value?.find((item) => item.id === routeTagId.value),
);
const isNotFound = computed(() => {
  if (!validTagId.value) return true;
  return (
    activeQuery.value.tags === undefined &&
    !tagPending.value &&
    !tagError.value &&
    tagData.value !== undefined &&
    !routeTag.value
  );
});
const waitingForRouteTag = computed(
  () => validTagId.value && activeQuery.value.tags === undefined && !tagData.value,
);
const skipCategoryFetch = computed(() => isNotFound.value || waitingForRouteTag.value);

const splitTags = computed(() => splitClassificationTags(tagData.value ?? []));
const genreTags = computed(() => splitTags.value.genreTags);
const endingTags = computed(() => splitTags.value.endingTags);
const endingNameSet = computed(() => new Set(endingTags.value.map((tag) => tag.name)));

const selectedTags = computed(() => {
  if (activeQuery.value.tags !== undefined) {
    const raw = activeQuery.value.tags;
    return (Array.isArray(raw) ? raw : [raw]).filter((tag): tag is string => Boolean(tag));
  }
  return routeTag.value ? [routeTag.value.name] : [];
});
const selectedTagSet = computed(() => new Set(selectedTags.value));
const selectedGenreTags = computed(() =>
  selectedTags.value.filter((name) => !endingNameSet.value.has(name)),
);
const selectedEnding = computed<string | null>(
  () => selectedTags.value.find((name) => endingNameSet.value.has(name)) ?? null,
);

const selectedType = computed<TypeFilterValue>(() => {
  if (activeQuery.value.type === 'Manga') return 'Manga';
  if (activeQuery.value.type === 'Novel') return 'Novel';
  return 'all';
});
const typeSpinStep = ref(0);
const searchKey = computed(() => String(activeQuery.value.key ?? ''));

const selectedTypeIndex = computed(() =>
  TYPE_OPTIONS.findIndex((option) => option.value === selectedType.value),
);
const quickTypeLabel = computed(() => TYPE_OPTIONS[selectedTypeIndex.value]?.label ?? '全部');
const nextTypeOption = computed(
  () => TYPE_OPTIONS[(selectedTypeIndex.value + 1) % TYPE_OPTIONS.length] ?? TYPE_OPTIONS[0],
);
const quickTypeHint = computed(
  () => `当前：${quickTypeLabel.value}，点击切换为${nextTypeOption.value.label}`,
);

const pushTagQuery = (nextTags: Array<string>) => {
  void navigateTo({
    path: route.path,
    query: { ...route.query, tags: nextTags.length > 0 ? nextTags : '', tagMatchMode: undefined },
  });
};

const selectType = (value: TypeFilterValue) => {
  if (value === selectedType.value) return;
  void navigateTo({
    path: route.path,
    query: { ...route.query, type: value === 'all' ? undefined : value },
  });
};

const cycleType = () => {
  typeSpinStep.value++;
  selectType(nextTypeOption.value.value);
};

const handleTypeSelect = (key: string) => {
  if (key === 'all' || key === 'Manga' || key === 'Novel') {
    selectType(key);
  }
};

const handleEndingSelect = (key: string) => {
  const withoutEnding = selectedTags.value.filter((name) => !endingNameSet.value.has(name));
  if (key === ALL_OPTION_KEY || selectedEnding.value === key) {
    if (withoutEnding.length === selectedTags.value.length) return;
    pushTagQuery(withoutEnding);
    return;
  }
  pushTagQuery([...withoutEnding, key]);
};

const handleGenreSelect = (key: string) => {
  if (key === ALL_OPTION_KEY) {
    const next = selectedEnding.value ? [selectedEnding.value] : [];
    if (next.length === selectedTags.value.length) return;
    pushTagQuery(next);
    return;
  }
  const next = selectedTagSet.value.has(key)
    ? selectedTags.value.filter((name) => name !== key)
    : [...selectedTags.value, key];
  pushTagQuery(next);
};

const clearFilters = () =>
  navigateTo({
    path: route.path,
    query: {
      ...route.query,
      tags: '',
      key: undefined,
      type: undefined,
      tagMatchMode: undefined,
    },
  });

const typeFilterOptions = computed<Array<FloatingFilterOption>>(() =>
  TYPE_OPTIONS.map((option) => ({
    key: option.value,
    label: option.label,
    active: selectedType.value === option.value,
  })),
);

const endingFilterOptions = computed<Array<FloatingFilterOption>>(() => [
  { key: ALL_OPTION_KEY, label: '全部', active: selectedEnding.value === null },
  ...endingTags.value.map((tag) => ({
    key: tag.name,
    label: tag.name,
    active: selectedEnding.value === tag.name,
  })),
]);

const genreFilterOptions = computed<Array<FloatingFilterOption>>(() => [
  { key: ALL_OPTION_KEY, label: '全部', active: selectedGenreTags.value.length === 0 },
  ...genreTags.value.map((tag) => ({
    key: tag.name,
    label: tag.name,
    active: selectedTagSet.value.has(tag.name),
  })),
]);

const filterTriggerLabel = computed(() => {
  const first = selectedTags.value[0];
  if (!first) return '筛选';
  return selectedTags.value.length > 1 ? `${first} +${selectedTags.value.length - 1}` : first;
});

const hasQueryFilter = computed(
  () =>
    activeQuery.value.tags !== undefined ||
    activeQuery.value.type !== undefined ||
    searchKey.value.trim().length > 0,
);

const hasActiveFilters = computed(
  () => selectedTags.value.length > 0 || selectedType.value !== 'all' || Boolean(searchKey.value),
);

const filterKey = computed(() =>
  JSON.stringify([
    skipCategoryFetch.value ? null : selectedTags.value,
    searchKey.value,
    selectedType.value,
  ]),
);
const query = computed(() => ({
  page: 1,
  tags: selectedTags.value,
  key: searchKey.value,
  tagMatchMode: 'ALL' as const,
  sortType: 'UPDATE' as const,
}));
const requestPage = async (page: number, signal?: AbortSignal): Promise<PublicWorkListOutput> => {
  const contentType =
    selectedType.value === 'Manga' || selectedType.value === 'Novel'
      ? selectedType.value
      : undefined;
  return fetchWorkPage(
    publicApi,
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
} = await useAsyncData(
  () => `category-works:${filterKey.value}`,
  (_, { signal }) =>
    skipCategoryFetch.value ? Promise.resolve({ total: 0, items: [] }) : requestPage(1, signal),
  { lazy: true, immediate: validTagId.value },
);
const pageStatus = computed<200 | 404 | 503>(() => {
  if (isNotFound.value) return 404;
  if (tagError.value || error.value) return 503;
  return 200;
});
watch(
  pageStatus,
  (code) => {
    if (code === 404) {
      showError(createError({ status: 404, statusText: 'Not Found', message: '分类不存在' }));
    } else if (code === 503) {
      showError(
        createError({
          status: 503,
          statusText: 'Service Unavailable',
          message: '服务暂时不可用',
        }),
      );
    }
  },
  { immediate: true },
);
const loading = computed(
  () =>
    !isNotFound.value &&
    !tagError.value &&
    !error.value &&
    (tagPending.value || pending.value || status.value === 'idle'),
);
const {
  works,
  total: totalWorks,
  hasRetained,
  showInitialLoading,
  isRefreshing,
  revision: listRevision,
  loadMore,
} = useWorkPagination({
  firstPage,
  resetKey: filterKey,
  pending: loading,
  keepPreviousData: true,
  clearPreviousWhen: skipCategoryFetch,
  requestPage,
});
const displayedSearchKey = useSettledValue(() => searchKey.value.trim(), isRefreshing);
const popoverMeta = computed(() =>
  (!loading.value || hasRetained.value) && !error.value && !tagError.value
    ? `共 ${totalWorks.value} 部作品`
    : undefined,
);
const hasPublicWorks = computed(() => {
  if (routeTag.value && routeTag.value.workTotal <= 0) return false;
  if (!loading.value && !tagError.value && !error.value) {
    return totalWorks.value > 0;
  }
  return (routeTag.value?.workTotal ?? 0) > 0;
});
const classifyHeading = computed(() => formatClassifyTagHeading(selectedTags.value));
useClassifySeo({
  tagNames: selectedTags,
  totalWorks,
  indexable: () => !hasQueryFilter.value && hasPublicWorks.value,
  canonicalPath: () =>
    routeTagId.value !== null ? resolveTagCanonicalPath(routeTagId.value) : route.path,
  works,
});
</script>

<template>
  <div class="category-results">
    <h1 class="sr-only">{{ classifyHeading }}</h1>

    <FloatingFilterDock
      v-if="!isNotFound"
      aria-label="分类作品筛选"
      popover-aria-label="分类筛选条件"
      :quick-label="quickTypeLabel"
      :quick-active="selectedType !== 'all'"
      :quick-hint="quickTypeHint"
      :quick-spin-step="typeSpinStep"
      :filter-label="filterTriggerLabel"
      :filter-active="selectedTags.length > 0"
      :popover-meta
      :show-reset="hasActiveFilters"
      reset-label="清空筛选"
      wide-popover
      @quick:click="cycleType"
      @reset="clearFilters"
    >
      <FloatingFilterRow
        label="类型"
        aria-label="按内容类型筛选"
        :options="typeFilterOptions"
        @select="handleTypeSelect"
      />
      <FloatingFilterRow
        v-if="endingTags.length > 0 || tagPending"
        label="结局"
        aria-label="按结局筛选"
        :options="endingFilterOptions"
        :loading="tagPending && endingTags.length === 0"
        :skeleton-widths="ENDING_SKELETON_WIDTHS"
        @select="handleEndingSelect"
      />
      <FloatingFilterRow
        v-if="genreTags.length > 0 || tagPending"
        label="题材"
        aria-label="按分类题材筛选"
        :options="genreFilterOptions"
        :loading="tagPending && genreTags.length === 0"
        :skeleton-widths="GENRE_SKELETON_WIDTHS"
        @select="handleGenreSelect"
      />
    </FloatingFilterDock>

    <BookshelfDisplay v-if="showInitialLoading" :works="[]" loading />
    <WorkInfiniteScroll
      v-else-if="works.length > 0"
      :revision="listRevision"
      class="category-infinite moelian-refresh-fade"
      :class="{ 'moelian-refresh-fade--active': isRefreshing }"
      :aria-busy="isRefreshing"
      @load="loadMore"
    >
      <BookshelfDisplay :works :highlight-query="displayedSearchKey" />
    </WorkInfiniteScroll>
    <EmptyState
      v-else
      class="moelian-refresh-fade"
      :class="{ 'moelian-refresh-fade--active': isRefreshing }"
      :aria-busy="isRefreshing"
      title="暂时没有找到相关作品"
      description="试试减少标签，或换个关键词吧。"
      action-label="查看全部作品"
      @action="clearFilters"
    />
  </div>
</template>

<style scoped>
.category-results {
  min-height: 100svh;
  padding-bottom: 64px;
  background: #eee3d3;
}

.category-infinite {
  --work-status-color: #808773;
}
</style>

<script setup lang="ts">
import { ContentType } from '@moelian/contracts/common';

const props = defineProps<{ contentType: 'manga' | 'novel' }>();
const { isMobile } = useDevice();
// 仅在书架主页关闭滚动边界回弹，避免固定导航下露出页面底色。
useHead({ htmlAttrs: { class: 'bookshelf-page-active' } });

const route = useRoute();
const activeQuery = useHydratedRouteQuery();
const apiContentType = computed(() =>
  props.contentType === 'manga' ? ContentType.Manga : ContentType.Novel,
);
const selectedTags = computed(() => {
  const tags = activeQuery.value.tags;
  return (Array.isArray(tags) ? tags : [tags]).filter((tag): tag is string => Boolean(tag));
});
const searchKey = computed(() => String(activeQuery.value.key ?? ''));
const hasQueryFilter = computed(
  () => searchKey.value.trim().length > 0 || selectedTags.value.length > 0,
);
const selectCategory = (tag: string | undefined) =>
  navigateTo({ path: route.path, query: { ...route.query, tags: tag } });
const clearFilters = () => navigateTo({ path: route.path });

const filterSignature = computed(() =>
  hasQueryFilter.value ? JSON.stringify([selectedTags.value, searchKey.value]) : 'canonical',
);
const listKey = computed(() => `${props.contentType}-list-data-${filterSignature.value}`);
const {
  data: firstPage,
  pending: listPending,
  status: listStatus,
  error: listError,
  refresh,
} = await useAsyncData(
  listKey,
  (_, { signal }) =>
    fetchWorkPage(
      {
        page: 1,
        contentType: apiContentType.value,
        key: searchKey.value,
        tags: [...selectedTags.value],
        sortType: 'UPDATE',
      },
      signal,
    ),
  { lazy: true },
);

const requestEvent = useRequestEvent();
if (import.meta.server && requestEvent) {
  watch(
    listError,
    (err) => {
      setResponseStatus(requestEvent, err ? 503 : 200);
    },
    { immediate: true },
  );
}

useSeoMeta({
  robots: () =>
    hasQueryFilter.value || listError.value
      ? 'noindex, follow'
      : 'index, follow, max-image-preview:large',
});

const workListLoading = useState<boolean>('work-list-loading', () => false);
if (import.meta.client) {
  watch(
    listPending,
    (loading) => {
      workListLoading.value = loading;
    },
    { immediate: true },
  );
  onScopeDispose(() => {
    workListLoading.value = false;
  });
}

const hasActiveFilter = hasQueryFilter;
const emptyDescription = computed(() =>
  searchKey.value.trim().length > 0
    ? `请尝试更换关键词「${searchKey.value.trim()}」或清除筛选后再次查找。`
    : '当前筛选条件下还没有收录作品，试试切换其他分类。',
);

const listLoading = computed(
  () => listPending.value || listStatus.value === 'idle' || (!firstPage.value && !listError.value),
);

const {
  works: cards,
  total: totalItems,
  showInitialLoading,
  isRefreshing,
  revision: listRevision,
  loadMore: loadMoreWorks,
} = useWorkPagination({
  firstPage,
  resetKey: () => `${props.contentType}:${filterSignature.value}`,
  pending: listLoading,
  keepPreviousData: true,
  requestPage: (page, signal) =>
    fetchWorkPage(
      {
        page,
        contentType: apiContentType.value,
        key: searchKey.value,
        tags: [...selectedTags.value],
        sortType: 'UPDATE',
      },
      signal,
    ),
});
const displayedEmpty = useSettledValue(
  () => ({
    description: emptyDescription.value,
    hasActiveFilter: hasActiveFilter.value,
  }),
  isRefreshing,
);
</script>

<template>
  <VContainer fluid class="shelf-page">
    <MobileCategoryShortcuts v-if="isMobile" :selected-tags @select="selectCategory" />
    <VRow class="justify-center content-row">
      <VCol>
        <NetworkErrorState
          v-if="listError"
          :retrying="listPending"
          @retry="refresh()"
          @home="navigateTo(`/${props.contentType}`)"
        />
        <BookshelfDisplay v-else-if="showInitialLoading" :works="[]" :mobile="isMobile" loading />

        <EmptyState
          v-else-if="totalItems === 0"
          class="moelian-refresh-fade"
          :class="{ 'moelian-refresh-fade--active': isRefreshing }"
          :aria-busy="isRefreshing"
          title="抱歉，没有找到相关作品"
          :description="displayedEmpty.description"
          :action-label="displayedEmpty.hasActiveFilter ? '查看全部作品' : undefined"
          @action="clearFilters"
        />

        <template v-else>
          <WorkInfiniteScroll
            :revision="listRevision"
            class="moelian-refresh-fade"
            :class="{ 'moelian-refresh-fade--active': isRefreshing }"
            :aria-busy="isRefreshing"
            @load="loadMoreWorks"
          >
            <BookshelfDisplay :works="cards" :mobile="isMobile" />
          </WorkInfiniteScroll>
        </template>
      </VCol>
    </VRow>
  </VContainer>
</template>

<style scoped>
.shelf-page {
  padding: 0;
}
@media (max-width: 760px) {
  .shelf-page {
    --shelf-header-height: 0px;
  }
}
.shelf-page > .content-row {
  margin: 0;
}
.shelf-page > .content-row > .v-col {
  padding: 0;
}
:global(html.bookshelf-page-active),
:global(html.bookshelf-page-active body) {
  overscroll-behavior-y: none;
}
</style>

<script setup lang="ts">
import { ContentType } from '@moelian/contracts/common';

const props = defineProps<{ contentType: 'manga' | 'novel'; mobile?: boolean }>();
// 仅在书架主页关闭滚动边界回弹，避免固定导航下露出页面底色。
useHead({ htmlAttrs: { class: 'bookshelf-page-active' } });

const route = useRoute();
const apiContentType = computed(() =>
  props.contentType === 'manga' ? ContentType.Manga : ContentType.Novel,
);
const selectedTags = computed(() => {
  const tags = route.query.tags;
  return (Array.isArray(tags) ? tags : [tags]).filter((tag): tag is string => Boolean(tag));
});
const searchKey = computed(() => String(route.query.key ?? ''));
const selectCategory = (tag: string | undefined) =>
  navigateTo({ path: route.path, query: { ...route.query, tags: tag } });
const clearFilters = () => navigateTo({ path: route.path });

const listKey = computed(() => `${props.contentType}-list-data-${JSON.stringify(route.query)}`);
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

const hasActiveFilter = computed(
  () => searchKey.value.trim().length > 0 || selectedTags.value.length > 0,
);
const emptyDescription = computed(() =>
  searchKey.value.trim().length > 0
    ? `请尝试更换关键词「${searchKey.value.trim()}」或清除筛选后再次查找。`
    : '当前筛选条件下还没有收录作品，试试切换其他分类。',
);

const {
  works: cards,
  total: totalItems,
  hasRetained,
  revision: listRevision,
  loadMore: loadMoreWorks,
} = useWorkPagination({
  firstPage,
  resetKey: () => JSON.stringify([props.contentType, route.query]),
  pending: listPending,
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
const showInitialLoading = computed(
  () =>
    !hasRetained.value && (listPending.value || listStatus.value === 'idle' || !firstPage.value),
);
const isRefreshing = computed(() => hasRetained.value && listPending.value);
</script>

<template>
  <VContainer
    fluid
    class="shelf-page"
    :class="{
      'shelf-page--mobile': props.mobile,
    }"
  >
    <MobileCategoryShortcuts v-if="props.mobile" :selected-tags @select="selectCategory" />
    <VRow class="justify-center content-row">
      <VCol>
        <NetworkErrorState
          v-if="listError"
          :retrying="listPending"
          @retry="refresh()"
          @home="navigateTo(`/${props.contentType}`)"
        />
        <BookshelfDisplay
          v-else-if="showInitialLoading"
          :works="[]"
          :mobile="props.mobile"
          loading
        />

        <EmptyState
          v-else-if="totalItems === 0"
          :class="{ 'bookshelf-refreshing': isRefreshing }"
          :aria-busy="isRefreshing"
          title="抱歉，没有找到相关作品"
          :description="emptyDescription"
          :action-label="hasActiveFilter ? '查看全部作品' : undefined"
          @action="clearFilters"
        />

        <template v-else>
          <WorkInfiniteScroll
            :revision="listRevision"
            class="bookshelf-infinite"
            :class="{ 'bookshelf-refreshing': isRefreshing }"
            :aria-busy="isRefreshing"
            @load="loadMoreWorks"
          >
            <BookshelfDisplay :works="cards" :mobile="props.mobile" />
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
.shelf-page--mobile {
  --shelf-header-height: 0px;
}
.shelf-page > .content-row {
  margin: 0;
}
.shelf-page > .content-row > .v-col {
  padding: 0;
}
.bookshelf-infinite {
  transition: opacity 160ms ease;
}
.bookshelf-refreshing {
  opacity: 0.62;
}
@media (prefers-reduced-motion: reduce) {
  .bookshelf-infinite {
    transition: none;
  }
}
:global(html.bookshelf-page-active),
:global(html.bookshelf-page-active body) {
  overscroll-behavior-y: none;
}
</style>

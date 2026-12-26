<script setup lang="ts">
import { ContentType } from '@moelian/contracts/common';
import type { PublicWorkListOutput } from '@moelian/contracts/public';

const props = defineProps<{ contentType: 'manga' | 'novel' }>();
const { isMobile } = useDevice();
const isActive = ref(true);
// 仅在书架主页关闭滚动边界回弹，避免固定导航下露出页面底色。
useHead({ htmlAttrs: { class: 'bookshelf-page-active' } });

const route = useRoute();
const publicApi = usePublicApi();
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
} = await useAsyncData(
  listKey,
  (_, { signal }) =>
    fetchWorkPage(
      publicApi,
      {
        page: 1,
        contentType: apiContentType.value,
        key: searchKey.value,
        tags: [...selectedTags.value],
        sortType: 'UPDATE',
      },
      signal,
    ),
  {
    lazy: true,
    getCachedData: (key, nuxtApp, { cause }) => {
      if (cause === 'refresh:manual') return undefined;
      return (nuxtApp.payload.data[key] ?? nuxtApp.static.data[key]) as
        | PublicWorkListOutput
        | undefined;
    },
  },
);

watch(
  [isActive, listError],
  ([active, err]) => {
    if (active && err) {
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

useSeoMeta({
  robots: () => (hasQueryFilter.value ? SEO_ROBOTS.noindex : SEO_ROBOTS.index),
});

const workListLoading = useState<boolean>('work-list-loading', () => false);
if (import.meta.client) {
  watch(
    [isActive, listPending],
    ([active, loading]) => {
      if (active) {
        workListLoading.value = loading;
      }
    },
    { immediate: true },
  );
  onDeactivated(() => {
    workListLoading.value = false;
  });
  onScopeDispose(() => {
    workListLoading.value = false;
  });
}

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
  abort: abortLoadMore,
} = useWorkPagination({
  firstPage,
  resetKey: () => `${props.contentType}:${filterSignature.value}`,
  pending: listLoading,
  keepPreviousData: true,
  requestPage: (page, signal) =>
    fetchWorkPage(
      publicApi,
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
    hasActiveFilter: hasQueryFilter.value,
  }),
  isRefreshing,
);

onActivated(() => {
  isActive.value = true;
});
onDeactivated(() => {
  isActive.value = false;
  abortLoadMore();
});
</script>

<template>
  <VContainer fluid class="shelf-page">
    <div class="shelf-shortcuts-host">
      <div class="shelf-shortcuts-slot">
        <MobileCategoryShortcuts v-if="isMobile" :selected-tags @select="selectCategory" />
      </div>
    </div>
    <VRow class="justify-center content-row">
      <VCol>
        <BookshelfDisplay v-if="showInitialLoading" :works="[]" loading />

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
            <BookshelfDisplay :works="cards" />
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
.shelf-shortcuts-host {
  display: none;
}
@media (max-width: 760px) {
  .shelf-page {
    --shelf-header-height: 0px;
  }
  .shelf-shortcuts-host {
    display: block;
    container-type: inline-size;
  }
  /* 与 MobileCategoryShortcuts 首行高度公式对齐，保证移动端水合挂载快捷分类零 CLS。 */
  .shelf-shortcuts-slot {
    min-height: calc(35px + 1.21875rem + clamp(0px, calc((100cqi - 20px) / 6 - 14px), 56px));
    background: #f8efe1;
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

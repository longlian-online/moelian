<script setup lang="ts">
const props = defineProps<{ contentType: 'manga' | 'novel'; mobile?: boolean }>();
const safariBook3dWorkaround = useSafariBook3dWorkaround();
// 仅在书架主页关闭滚动边界回弹，避免固定导航下露出页面底色。
useHead({ htmlAttrs: { class: 'bookshelf-page-active' } });

const route = useRoute();
const webWorkStore = useWebWorkStore();
const workState = computed(() =>
  props.contentType === 'manga' ? webWorkStore.mangaState : webWorkStore.novelState,
);
const totalItems = computed(() => workState.value.data?.total ?? 0);
const {
  works: cards,
  revision: listRevision,
  loadMore: loadMoreWorks,
} = useWorkPagination({
  firstPage: () => workState.value.data,
  resetKey: () => JSON.stringify([props.contentType, route.query]),
  pending: () => workState.value.isLoading,
  requestPage: (page, signal) =>
    fetchWorkPage(
      {
        page,
        contentType: workState.value.contentType,
        key: workState.value.searchKey,
        tags: [...workState.value.tags],
        sortType: 'UPDATE',
      },
      signal,
    ),
});
const { refresh, status: listStatus } = await useAsyncData(
  computed(() => `${props.contentType}-list-data-${JSON.stringify(route.query)}`),
  async () => {
    const rawTags = route.query.tags;
    workState.value.tags = (Array.isArray(rawTags) ? rawTags : [rawTags]).filter(
      (tag): tag is string => Boolean(tag),
    );
    workState.value.searchKey = String(route.query.key ?? '');
    workState.value.inputKey = workState.value.searchKey;
    workState.value.page = 1;
    await webWorkStore.fetchWorkList(workState.value);
    return cards.value;
  },
  { lazy: true },
);

const listReady = computed(
  () =>
    !workState.value.isLoading &&
    listStatus.value === 'success' &&
    !workState.value.error &&
    workState.value.data !== null,
);

useListViewAnalytics(() => {
  if (!listReady.value || workState.value.searchKey.trim().length > 0) return undefined;
  return {
    listType: props.contentType === 'novel' ? 'novel_shelf' : 'manga_shelf',
    deviceType: resolveDeviceType(props.mobile),
    ...(workState.value.tags.length > 0 ? { tagCount: workState.value.tags.length } : {}),
  };
});

useSearchResultAnalytics(() => ({
  keyword: workState.value.searchKey,
  tab: props.contentType,
  resultCount: totalItems.value,
  ready: listReady.value,
}));
</script>

<template>
  <v-container
    fluid
    class="shelf-page"
    :class="{
      'shelf-page--mobile': props.mobile,
      'safari-book3d-workaround': safariBook3dWorkaround,
    }"
  >
    <v-row justify="center" class="content-row">
      <v-col>
        <NetworkErrorState
          v-if="workState.error"
          :retrying="workState.isLoading"
          @retry="refresh()"
          @home="navigateTo('/')"
        />
        <BookshelfDisplay
          v-else-if="workState.isLoading || listStatus === 'idle' || !workState.data"
          :works="[]"
          :mobile="props.mobile"
          :content-type="props.contentType"
          loading
        />

        <template v-else-if="totalItems === 0">
          <v-alert type="info" icon="mdi-magnify-remove-outline" variant="tonal" class="mt-10 pa-6">
            <h3 class="text-h6 mb-2">抱歉，没有找到相关作品</h3>
            <p>请尝试更换关键词 **「{{ workState.searchKey }}」** 或清除搜索内容后再次查找。</p>
          </v-alert>
        </template>

        <template v-else>
          <WorkInfiniteScroll
            :revision="listRevision"
            class="bookshelf-infinite"
            @load="loadMoreWorks"
          >
            <BookshelfDisplay
              :works="cards"
              :mobile="props.mobile"
              :content-type="props.contentType"
            >
              <nav v-if="props.mobile" class="mobile-bookshelf-tabs" aria-label="作品类型">
                <NuxtLink
                  to="/manga"
                  class="mobile-bookshelf-tab"
                  :class="{
                    'mobile-bookshelf-tab--active': props.contentType === 'manga',
                  }"
                  :aria-current="props.contentType === 'manga' ? 'page' : undefined"
                  >漫画</NuxtLink
                >
                <NuxtLink
                  to="/novel"
                  class="mobile-bookshelf-tab"
                  :class="{
                    'mobile-bookshelf-tab--active': props.contentType === 'novel',
                  }"
                  :aria-current="props.contentType === 'novel' ? 'page' : undefined"
                  >小说</NuxtLink
                >
              </nav>
            </BookshelfDisplay></WorkInfiniteScroll
          >
        </template>
      </v-col>
    </v-row>
  </v-container>
</template>

<style scoped>
.shelf-page {
  padding: 0;
}
/* Safari 3D 兼容规则仅限书架主页，避免影响详情、推荐等复用书体。 */
.safari-book3d-workaround :deep(.book-3d-home .book-body) {
  transform: translateZ(0);
}
.shelf-page > .content-row {
  margin: 0;
}
.shelf-page > .content-row > .v-col {
  padding: 0;
}

.mobile-bookshelf-tabs {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 2;
  display: flex;
  justify-content: center;
  align-items: stretch;
  gap: 24px;
  height: 36px;
}
.mobile-bookshelf-tab {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 74px;
  padding: 0 16px;
  color: #705039;
  font-size: 16px;
  font-family: system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-weight: 600;
  letter-spacing: 2px;
  text-decoration: none;
  -webkit-tap-highlight-color: transparent;
}
.mobile-bookshelf-tab--active {
  color: #705039;
  font-weight: 700;
}
.mobile-bookshelf-tab--active::after {
  content: '';
  position: absolute;
  bottom: 2px;
  left: calc(50% - 12px);
  width: 24px;
  height: 3px;
  border-radius: 3px;
  background: #e49c5b;
}
.mobile-bookshelf-tab:focus-visible {
  outline: 2px solid #bd8f5e;
  outline-offset: -3px;
}

.shelf-page--mobile .mobile-bookshelf-tabs {
  height: 44px;
}
.shelf-page--mobile .mobile-bookshelf-tab--active::after {
  bottom: 8px;
}
:global(html.bookshelf-page-active),
:global(html.bookshelf-page-active body) {
  overscroll-behavior-y: none;
}
</style>

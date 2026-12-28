<script setup lang="ts">
import { OG_BRAND_COPY } from '#shared/seo/og-card';
import { ContentType } from '@moelian/contracts/common';
import { buildListSeoDescription, SEO_SECTION_TITLES } from '~/lib/seo/metadata';
import { buildCollectionPageGraph } from '~/lib/seo/schema';
import { resolveWorkCanonicalPath } from '~/lib/seo/url';

const props = defineProps<{ contentType: 'manga' | 'novel' }>();
const { isMobile } = useDevice();
const isActive = ref(true);
const infiniteScroll = useTemplateRef<{ reset: (side?: 'start' | 'end' | 'both') => void }>(
  'infiniteScroll',
);

const route = useRoute();
const siteOrigin = useSiteOrigin();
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
  { lazy: true },
);

watch(
  [listError, isActive],
  ([err, active]) => {
    if (err && active) {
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

const sectionTitle = computed(() => SEO_SECTION_TITLES[props.contentType]);
const sectionDescription = computed(() => buildListSeoDescription(props.contentType));
const sectionCanonicalPath = computed(() => `/${props.contentType}`);
const coverPreconnectOrigin = computed(() => {
  const firstCoverUrl = firstPage.value?.items.find((work) => Boolean(work.coverUrl))?.coverUrl;
  if (!firstCoverUrl) return null;
  try {
    const parsed = new URL(firstCoverUrl);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.origin !== siteOrigin.value
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
});

// 仅在书架主页关闭滚动边界回弹，避免固定导航下露出页面底色，并预连首屏封面图 CDN 域名。
useHead({
  htmlAttrs: { class: 'bookshelf-page-active' },
  link: computed(() =>
    coverPreconnectOrigin.value
      ? [
          {
            key: 'moelian-preconnect-cover',
            rel: 'preconnect' as const,
            href: coverPreconnectOrigin.value,
          },
        ]
      : [],
  ),
});

usePageSeo({
  title: sectionTitle,
  description: sectionDescription,
  indexable: () => !hasQueryFilter.value,
  canonicalPath: sectionCanonicalPath,
  ogType: 'website',
  ogCard: () =>
    props.contentType === 'manga'
      ? {
          // 根域名 / 经 301 落至 /manga，入口页 OG 采用全站品牌主卡覆盖漫画与小说。
          variant: 'page',
          title: OG_BRAND_COPY.homeTitle,
          subtitle: OG_BRAND_COPY.homeSubtitle,
        }
      : {
          variant: 'page',
          title: sectionTitle.value,
          subtitle: OG_BRAND_COPY.sectionSubtitle,
        },
  jsonLd: () => {
    if (hasQueryFilter.value) return null;
    const items = (firstPage.value?.items ?? []).map((work) => ({
      name: work.title,
      path: resolveWorkCanonicalPath(work.contentType, work.id),
      image: work.coverUrl,
    }));
    return buildCollectionPageGraph(siteOrigin.value, {
      name: sectionTitle.value,
      description: sectionDescription.value,
      path: sectionCanonicalPath.value,
      breadcrumbs: [
        { name: siteMeta.name, path: '/' },
        { name: sectionTitle.value, path: sectionCanonicalPath.value },
      ],
      items,
    });
  },
});

const workListLoading = useState<boolean>('work-list-loading', () => false);
if (import.meta.client) {
  watch(
    [listPending, isActive],
    ([loading, active]) => {
      if (!active) return;
      workListLoading.value = loading;
    },
    { immediate: true },
  );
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
  pause: pauseLoadMore,
  resume: resumeLoadMore,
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
  if (resumeLoadMore()) {
    infiniteScroll.value?.reset('end');
  }
});

onDeactivated(() => {
  isActive.value = false;
  workListLoading.value = false;
  pauseLoadMore();
});
</script>

<template>
  <div class="shelf-page">
    <h1 class="sr-only">{{ siteMeta.name }} {{ sectionTitle }}</h1>
    <div class="shelf-shortcuts-host">
      <div class="shelf-shortcuts-slot">
        <MobileCategoryShortcuts v-if="isMobile" :selected-tags @select="selectCategory" />
      </div>
    </div>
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

    <WorkInfiniteScroll
      v-else
      ref="infiniteScroll"
      :revision="listRevision"
      class="moelian-refresh-fade"
      :class="{ 'moelian-refresh-fade--active': isRefreshing }"
      :aria-busy="isRefreshing"
      @load="loadMoreWorks"
    >
      <BookshelfDisplay :works="cards" />
    </WorkInfiniteScroll>
  </div>
</template>

<style scoped>
.shelf-page {
  width: 100%;
  min-width: 0;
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
:global(html.bookshelf-page-active),
:global(html.bookshelf-page-active body) {
  overscroll-behavior-y: none;
}
</style>

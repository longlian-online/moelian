<script setup lang="ts">
import type { LocationQuery } from 'vue-router';

import { normalizeCanonicalPath } from '#shared/seo/indexability';
import { OG_BRAND_COPY } from '#shared/seo/og-card';
import { resolveCrossOrigin } from '#shared/utils/site-origin';
import type { LengthType, PublicWorkSort, SerialStatus } from '@moelian/contracts/common';
import { ContentType } from '@moelian/contracts/common';
import type { PublicWorkListOutput } from '@moelian/contracts/public';
import { buildListSeoDescription, SEO_SECTION_TITLES } from '~/lib/seo/metadata';
import { buildCollectionPageGraph } from '~/lib/seo/schema';
import { resolveWorkCanonicalPath } from '~/lib/seo/url';

const props = defineProps<{ contentType: 'manga' | 'novel' }>();
const { isMobile } = useDevice();
const isActive = ref(true);

const route = useRoute();
const siteOrigin = useSiteOrigin();
const publicApi = usePublicApi();
const activeQuery = useHydratedRouteQuery();
const apiContentType = computed(() =>
  props.contentType === 'manga' ? ContentType.Manga : ContentType.Novel,
);
const sectionCanonicalPath = computed(() => `/${props.contentType}`);
const isRouteActive = computed(
  () => isActive.value && normalizeCanonicalPath(route.path) === sectionCanonicalPath.value,
);

// KeepAlive 失活时冻结路由查询快照，防止其它页面的 query 变更触发后台误请求或污染 retainedPage。
const effectiveQuery = shallowRef<LocationQuery>(isRouteActive.value ? activeQuery.value : {});
watch(
  [activeQuery, isRouteActive],
  ([nextQuery, active]) => {
    if (active) {
      effectiveQuery.value = nextQuery;
    }
  },
  { flush: 'sync' },
);

const parsedQuery = computed(() => parseWorkLibraryQuery(effectiveQuery.value));
const hasActiveFilter = computed(() => hasActiveWorkLibraryFilters(parsedQuery.value));
const hasNonCanonicalQuery = computed(() => hasNonCanonicalWorkLibraryQuery(parsedQuery.value));

const updateQuery = (patch: WorkLibraryQueryPatch, options?: { replace?: boolean }) =>
  navigateTo(
    { path: route.path, query: buildWorkLibraryQuery(route.query, patch) },
    options?.replace ? { replace: true } : undefined,
  );

const handleSortChange = (sortType: PublicWorkSort) => {
  void updateQuery({ sortType });
};

const handleLengthChange = (lengthType: LengthType | undefined) => {
  void updateQuery({ lengthType: lengthType ?? null });
};

const handleSerialStatusChange = (serialStatus: SerialStatus | undefined) => {
  void updateQuery({ serialStatus: serialStatus ?? null });
};

const selectCategory = (tag: string | undefined) => {
  void updateQuery({ tags: tag ? [tag] : [] });
};

const resetLibraryFilters = () => {
  void updateQuery({ lengthType: null, serialStatus: null });
};

const clearFilters = () =>
  updateQuery({
    lengthType: null,
    serialStatus: null,
    tags: [],
    key: null,
  });

const scrollToListTop = () => {
  if (!import.meta.client) return;
  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
};

const handlePageChange = (page: number) => {
  if (page === parsedQuery.value.page) return;
  void updateQuery({ page });
  scrollToListTop();
};

const querySignature = computed(() =>
  hasNonCanonicalQuery.value
    ? JSON.stringify([
        parsedQuery.value.sortType,
        parsedQuery.value.lengthType ?? null,
        parsedQuery.value.serialStatus ?? null,
        parsedQuery.value.tags,
        parsedQuery.value.key,
        parsedQuery.value.page,
      ])
    : 'canonical',
);
const listKey = computed(() => `${props.contentType}-list-data-${querySignature.value}`);
const {
  data: pageData,
  pending: listPending,
  status: listStatus,
  error: listError,
} = await useAsyncData(
  listKey,
  (_, { signal }) =>
    fetchWorkPage(
      publicApi,
      {
        page: parsedQuery.value.page,
        limit: PUBLIC_WORK_PAGE_LIMIT,
        contentType: apiContentType.value,
        lengthType: parsedQuery.value.lengthType,
        serialStatus: parsedQuery.value.serialStatus,
        key: parsedQuery.value.key,
        tags: [...parsedQuery.value.tags],
        tagMatchMode: parsedQuery.value.tags.length > 0 ? 'ALL' : undefined,
        sortType: parsedQuery.value.sortType,
      },
      signal,
    ),
  { lazy: true },
);

watch(
  [listError, isRouteActive],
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

const listLoading = computed(
  () => listPending.value || listStatus.value === 'idle' || (!pageData.value && !listError.value),
);

const outOfBoundsFallbackPage = computed<number | null>(() => {
  if (listLoading.value || listError.value || !pageData.value) return null;
  if (parsedQuery.value.page <= 1) return null;
  const maxValidPage = Math.max(1, Math.ceil(pageData.value.total / PUBLIC_WORK_PAGE_LIMIT));
  return parsedQuery.value.page > maxValidPage ? maxValidPage : null;
});

const retainedPage = shallowRef<PublicWorkListOutput | null>(
  outOfBoundsFallbackPage.value === null ? (pageData.value ?? null) : null,
);
watch(
  [pageData, listLoading, listError, outOfBoundsFallbackPage, isRouteActive],
  ([nextPage, loading, err, fallbackPage, active]) => {
    if (active && !loading && !err && nextPage && fallbackPage === null) {
      retainedPage.value = nextPage;
    }
  },
  { immediate: true },
);

const isRedirectingOutOfBounds = computed(() => outOfBoundsFallbackPage.value !== null);
const showInitialLoading = computed(
  () => (listLoading.value || isRedirectingOutOfBounds.value) && retainedPage.value === null,
);
const isRefreshing = computed(
  () => (listLoading.value || isRedirectingOutOfBounds.value) && retainedPage.value !== null,
);
const displayedPage = computed(() =>
  isRefreshing.value ? retainedPage.value : (pageData.value ?? retainedPage.value),
);
const cards = computed(() => displayedPage.value?.items ?? []);
const totalItems = computed(() => displayedPage.value?.total ?? 0);
const pageCount = computed(() => Math.ceil(totalItems.value / PUBLIC_WORK_PAGE_LIMIT));

if (import.meta.client) {
  watch(
    [outOfBoundsFallbackPage, isRouteActive],
    ([fallbackPage, active]) => {
      if (!active || fallbackPage === null) return;
      void updateQuery({ page: fallbackPage }, { replace: true });
    },
    { immediate: true },
  );
}

const sectionTitle = computed(() => SEO_SECTION_TITLES[props.contentType]);
const sectionDescription = computed(() => buildListSeoDescription(props.contentType));
const coverPreconnectOrigin = computed(() =>
  resolveCrossOrigin(
    pageData.value?.items.find((work) => Boolean(work.coverUrl))?.coverUrl,
    siteOrigin.value,
  ),
);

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

const { title: pageTitle } = usePageSeo({
  title: sectionTitle,
  titlePlacement: 'prefix',
  description: sectionDescription,
  indexable: () => !hasNonCanonicalQuery.value,
  canonicalPath: sectionCanonicalPath,
  ogType: 'website',
  ogCard: () => ({
    variant: 'page',
    title: sectionTitle.value,
    subtitle: OG_BRAND_COPY.sectionSubtitle,
  }),
  jsonLd: () => {
    if (hasNonCanonicalQuery.value) return null;
    const items = (pageData.value?.items ?? []).map((work) => ({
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
    [listPending, isRouteActive],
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
  parsedQuery.value.key.trim().length > 0
    ? `请尝试更换关键词「${parsedQuery.value.key.trim()}」或清除筛选后再次查找。`
    : '当前筛选条件下还没有收录作品，试试放宽筛选条件。',
);

const displayedEmpty = useSettledValue(
  () => ({
    description: emptyDescription.value,
    hasActiveFilter: hasActiveFilter.value,
  }),
  isRefreshing,
);
const displayedSearchKey = useSettledValue(() => parsedQuery.value.key.trim(), isRefreshing);

onActivated(() => {
  isActive.value = true;
});

onDeactivated(() => {
  isActive.value = false;
  workListLoading.value = false;
});
</script>

<template>
  <div class="shelf-page">
    <h1 class="sr-only">{{ pageTitle }}</h1>

    <div class="shelf-shortcuts-host">
      <div class="shelf-shortcuts-slot">
        <MobileCategoryShortcuts
          v-if="isMobile"
          :selected-tags="parsedQuery.tags"
          @select="selectCategory"
        />
      </div>
    </div>

    <WorkLibraryFilterBar
      :content-type="props.contentType"
      :sort-type="parsedQuery.sortType"
      :length-type="parsedQuery.lengthType"
      :serial-status="parsedQuery.serialStatus"
      @update:sort-type="handleSortChange"
      @update:length-type="handleLengthChange"
      @update:serial-status="handleSerialStatusChange"
      @reset="resetLibraryFilters"
    />

    <BookshelfDisplay v-if="showInitialLoading" :works="[]" loading />

    <EmptyState
      v-else-if="totalItems === 0 && outOfBoundsFallbackPage === null"
      class="moelian-refresh-fade"
      :class="{ 'moelian-refresh-fade--active': isRefreshing }"
      :aria-busy="isRefreshing"
      title="抱歉，没有找到相关作品"
      :description="displayedEmpty.description"
      :action-label="displayedEmpty.hasActiveFilter ? '查看全部作品' : undefined"
      @action="clearFilters"
    />

    <div
      v-else
      class="shelf-results moelian-refresh-fade"
      :class="{ 'moelian-refresh-fade--active': isRefreshing }"
      :aria-busy="isRefreshing"
    >
      <BookshelfDisplay :works="cards" :highlight-query="displayedSearchKey" />

      <nav v-if="pageCount > 1" class="library-pagination" aria-label="分页导航">
        <VPagination
          :model-value="Math.min(parsedQuery.page, pageCount)"
          :length="pageCount"
          :total-visible="isMobile ? 5 : 7"
          density="comfortable"
          rounded="circle"
          active-color="#ad4714"
          color="#6b5040"
          @update:model-value="handlePageChange"
        />
      </nav>
    </div>
  </div>
</template>

<style scoped>
.shelf-page {
  width: 100%;
  min-width: 0;
  padding: 0;
}

.shelf-results {
  width: 100%;
  min-width: 0;
}

.shelf-shortcuts-host {
  display: none;
}

.library-pagination {
  display: flex;
  justify-content: center;
  padding: 20px 16px 78px;
  background: #f8efe1;
  border-top: 1px solid #e7d8c7;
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

  .library-pagination {
    padding: 14px 8px 66px;
  }
}

:global(html.bookshelf-page-active),
:global(html.bookshelf-page-active body) {
  overscroll-behavior-y: none;
}
</style>

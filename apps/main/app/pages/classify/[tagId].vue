<script setup lang="ts">
import { PublicTagIdParamsSchema } from '@moelian/contracts/public';
import type { PublicTagItem, PublicWorkListOutput } from '@moelian/contracts/public';
import { formatClassifyTagHeading } from '~/lib/seo/metadata';
import { resolveTagCanonicalPath } from '~/lib/seo/url';

definePageMeta({
  layoutClass: 'classify-layout',
});

const route = useRoute();
const publicApi = usePublicApi();
const activeQuery = useHydratedRouteQuery();
const parsedTagParams = computed(() => PublicTagIdParamsSchema.safeParse(route.params));
const validTagId = computed(() => parsedTagParams.value.success);
const routeTagId = computed<number | null>(() =>
  parsedTagParams.value.success ? parsedTagParams.value.data.tagId : null,
);
const { isMobile } = useDevice();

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

const genreTags = computed<Array<PublicTagItem>>(() =>
  (tagData.value ?? []).filter((tag) => tag.kind === 'Genre'),
);
const endingTags = computed<Array<PublicTagItem>>(() =>
  (tagData.value ?? []).filter((tag) => tag.kind === 'Ending'),
);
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

const FILTER_ENDING_SKELETON_COUNT = 3;
const FILTER_GENRE_SKELETON_SLOTS = [
  { id: 1, width: '56px' },
  { id: 2, width: '70px' },
  { id: 3, width: '62px' },
  { id: 4, width: '76px' },
  { id: 5, width: '58px' },
  { id: 6, width: '68px' },
  { id: 7, width: '64px' },
  { id: 8, width: '74px' },
] as const;

const typeOptions = [
  { title: '全部', value: 'all' },
  { title: '漫画', value: 'Manga' },
  { title: '小说', value: 'Novel' },
] as const;
type TypeFilterValue = (typeof typeOptions)[number]['value'];

const selectedType = computed<TypeFilterValue>(() => {
  if (activeQuery.value.type === 'Manga') return 'Manga';
  if (activeQuery.value.type === 'Novel') return 'Novel';
  return 'all';
});
const searchKey = computed(() => String(activeQuery.value.key ?? ''));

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

const toggleGenreTag = (tagName: string) => {
  const next = selectedTagSet.value.has(tagName)
    ? selectedTags.value.filter((name) => name !== tagName)
    : [...selectedTags.value, tagName];
  pushTagQuery(next);
};

const toggleEndingTag = (tagName: string) => {
  const withoutEnding = selectedTags.value.filter((name) => !endingNameSet.value.has(name));
  const next = selectedEnding.value === tagName ? withoutEnding : [...withoutEnding, tagName];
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

const drawerOpen = ref(false);
const draftType = ref<TypeFilterValue>('all');
const draftGenreTags = ref<Array<string>>([]);
const draftEnding = ref<string | null>(null);
const draftGenreSet = computed(() => new Set(draftGenreTags.value));
const drawerTitleId = useId();

const openDrawer = () => {
  draftType.value = selectedType.value;
  draftGenreTags.value = [...selectedGenreTags.value];
  draftEnding.value = selectedEnding.value;
  drawerOpen.value = true;
};

const toggleDraftGenre = (tagName: string) => {
  draftGenreTags.value = draftGenreSet.value.has(tagName)
    ? draftGenreTags.value.filter((name) => name !== tagName)
    : [...draftGenreTags.value, tagName];
};

const toggleDraftEnding = (tagName: string) => {
  draftEnding.value = draftEnding.value === tagName ? null : tagName;
};

const resetDraft = () => {
  draftType.value = 'all';
  draftGenreTags.value = [];
  draftEnding.value = null;
};

const draftActiveCount = computed(
  () =>
    (draftType.value !== 'all' ? 1 : 0) +
    draftGenreTags.value.length +
    (draftEnding.value !== null ? 1 : 0),
);

const applyDrawer = () => {
  drawerOpen.value = false;
  const nextTags = draftEnding.value
    ? [...draftGenreTags.value, draftEnding.value]
    : [...draftGenreTags.value];
  void navigateTo({
    path: route.path,
    query: {
      ...route.query,
      type: draftType.value === 'all' ? undefined : draftType.value,
      tags: nextTags.length > 0 ? nextTags : '',
      tagMatchMode: undefined,
    },
  });
};

const mobileTypeLabel = computed(() => {
  if (selectedType.value === 'Manga') return '漫画';
  if (selectedType.value === 'Novel') return '小说';
  return '内容类型';
});

const mobileGenreLabel = computed(() => {
  const first = selectedGenreTags.value[0];
  if (!first) return '分类题材';
  return selectedGenreTags.value.length > 1
    ? `${first} +${selectedGenreTags.value.length - 1}`
    : first;
});

const mobileEndingLabel = computed(() => selectedEnding.value ?? '结局');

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
    <section class="category-filter-bar" aria-label="作品筛选">
      <div class="mobile-filter-bar" role="group" aria-label="筛选条件">
        <button
          type="button"
          class="mobile-filter-tab"
          :class="{ 'mobile-filter-tab--active': selectedType !== 'all' }"
          aria-haspopup="dialog"
          :aria-expanded="drawerOpen"
          @click="openDrawer"
        >
          <span class="mobile-filter-tab-text">{{ mobileTypeLabel }}</span>
          <VIcon
            :icon="drawerOpen ? 'mdi:chevron-up' : 'mdi:chevron-down'"
            size="16"
            aria-hidden="true"
          />
        </button>

        <button
          type="button"
          class="mobile-filter-tab"
          :class="{ 'mobile-filter-tab--active': selectedGenreTags.length > 0 }"
          aria-haspopup="dialog"
          :aria-expanded="drawerOpen"
          @click="openDrawer"
        >
          <span class="mobile-filter-tab-text">{{ mobileGenreLabel }}</span>
          <VIcon
            :icon="drawerOpen ? 'mdi:chevron-up' : 'mdi:chevron-down'"
            size="16"
            aria-hidden="true"
          />
        </button>

        <button
          type="button"
          class="mobile-filter-tab"
          :class="{ 'mobile-filter-tab--active': selectedEnding !== null }"
          aria-haspopup="dialog"
          :aria-expanded="drawerOpen"
          @click="openDrawer"
        >
          <span class="mobile-filter-tab-text">{{ mobileEndingLabel }}</span>
          <VIcon
            :icon="drawerOpen ? 'mdi:chevron-up' : 'mdi:chevron-down'"
            size="16"
            aria-hidden="true"
          />
        </button>
      </div>

      <div class="filter-inner">
        <div class="filter-toolbar">
          <div class="filter-toolbar-left">
            <div class="type-segment" role="group" aria-label="内容类型">
              <button
                v-for="option in typeOptions"
                :key="option.value"
                type="button"
                class="type-segment-btn"
                :aria-pressed="selectedType === option.value"
                @click="selectType(option.value)"
              >
                {{ option.title }}
              </button>
            </div>

            <div v-if="endingTags.length > 0" class="ending-group" role="group" aria-label="结局">
              <span class="filter-group-label">结局</span>
              <button
                v-for="tag in endingTags"
                :key="tag.id"
                type="button"
                class="tag-pill"
                :aria-pressed="selectedEnding === tag.name"
                @click="toggleEndingTag(tag.name)"
              >
                {{ tag.name }}
              </button>
            </div>
            <div v-else-if="tagPending" class="ending-group" aria-hidden="true">
              <span class="filter-group-label">结局</span>
              <span
                v-for="slot in FILTER_ENDING_SKELETON_COUNT"
                :key="slot"
                class="tag-pill-skeleton moelian-skeleton"
              />
            </div>
          </div>

          <div class="filter-meta">
            <span
              v-if="(!loading || hasRetained) && !error && !tagError"
              class="filter-count moelian-refresh-fade"
              :class="{ 'moelian-refresh-fade--active': isRefreshing }"
            >
              {{ totalWorks }} 部作品
            </span>
            <button
              v-if="hasActiveFilters"
              type="button"
              class="filter-reset"
              @click="clearFilters"
            >
              清空筛选
            </button>
          </div>
        </div>

        <div v-if="genreTags.length > 0" class="filter-tags" role="group" aria-label="分类题材">
          <button
            v-for="tag in genreTags"
            :key="tag.id"
            type="button"
            class="tag-pill"
            :aria-pressed="selectedTagSet.has(tag.name)"
            @click="toggleGenreTag(tag.name)"
          >
            {{ tag.name }}
          </button>
        </div>
        <div v-else-if="tagPending" class="filter-tags" aria-hidden="true">
          <span
            v-for="slot in FILTER_GENRE_SKELETON_SLOTS"
            :key="slot.id"
            class="tag-pill-skeleton moelian-skeleton"
            :style="{ width: slot.width }"
          />
        </div>
      </div>
    </section>

    <VBottomSheet
      v-if="isMobile"
      v-model="drawerOpen"
      content-class="category-filter-sheet-content"
    >
      <div class="filter-sheet" role="dialog" :aria-labelledby="drawerTitleId">
        <div class="filter-sheet-handle" aria-hidden="true" />
        <header class="filter-sheet-header">
          <h2 :id="drawerTitleId" class="filter-sheet-title">筛选作品</h2>
          <button
            type="button"
            class="filter-sheet-close"
            aria-label="关闭筛选"
            @click="drawerOpen = false"
          >
            <VIcon icon="mdi:close" size="20" aria-hidden="true" />
          </button>
        </header>

        <div class="filter-sheet-body">
          <section class="sheet-section">
            <h3 class="sheet-section-title">内容类型</h3>
            <div class="sheet-grid sheet-grid--3">
              <button
                v-for="option in typeOptions"
                :key="option.value"
                type="button"
                class="sheet-tile"
                :aria-pressed="draftType === option.value"
                @click="draftType = option.value"
              >
                {{ option.title }}
              </button>
            </div>
          </section>

          <section v-if="genreTags.length > 0" class="sheet-section">
            <div class="sheet-section-head">
              <h3 class="sheet-section-title">分类题材</h3>
              <span class="sheet-section-hint">可多选</span>
            </div>
            <div class="sheet-grid">
              <button
                v-for="tag in genreTags"
                :key="tag.id"
                type="button"
                class="sheet-tile"
                :aria-pressed="draftGenreSet.has(tag.name)"
                @click="toggleDraftGenre(tag.name)"
              >
                {{ tag.name }}
              </button>
            </div>
          </section>

          <section v-if="endingTags.length > 0" class="sheet-section">
            <div class="sheet-section-head">
              <h3 class="sheet-section-title">结局</h3>
              <span class="sheet-section-hint">单选</span>
            </div>
            <div class="sheet-grid sheet-grid--3">
              <button
                v-for="tag in endingTags"
                :key="tag.id"
                type="button"
                class="sheet-tile"
                :aria-pressed="draftEnding === tag.name"
                @click="toggleDraftEnding(tag.name)"
              >
                {{ tag.name }}
              </button>
            </div>
          </section>
        </div>

        <footer class="filter-sheet-footer">
          <div class="sheet-action-group">
            <button
              type="button"
              class="sheet-action-btn sheet-action-btn--reset"
              @click="resetDraft"
            >
              重置
            </button>
            <button
              type="button"
              class="sheet-action-btn sheet-action-btn--confirm"
              @click="applyDrawer"
            >
              确认{{ draftActiveCount > 0 ? ` (${draftActiveCount})` : '' }}
            </button>
          </div>
        </footer>
      </div>
    </VBottomSheet>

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
  min-height: 100vh;
  background: #eee3d3;
}
.category-filter-bar {
  background: #f8efe1;
  border-bottom: 1px solid #e7d8c7;
  color: #594032;
}
.mobile-filter-bar {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: center;
  height: 44px;
  padding-inline: 8px;
}
.mobile-filter-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  height: 100%;
  padding: 0 6px;
  border: 0;
  background: transparent;
  color: #6b5040;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.mobile-filter-tab + .mobile-filter-tab::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  width: 1px;
  height: 14px;
  transform: translateY(-50%);
  background: #e3d3be;
}
.mobile-filter-tab--active {
  color: var(--site-navigation-orange, #b84f1a);
  font-weight: 700;
}
.mobile-filter-tab-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.filter-inner {
  max-width: 1248px;
  margin-inline: auto;
  padding: 14px 24px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.filter-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.filter-toolbar-left {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-wrap: wrap;
}
.type-segment {
  display: inline-flex;
  align-items: center;
  padding: 3px;
  border-radius: 999px;
  background: #ede0cc;
  flex-shrink: 0;
}
.type-segment-btn {
  min-width: 54px;
  height: 30px;
  padding: 0 13px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #7c6252;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    box-shadow 150ms ease;
}
.type-segment-btn:hover {
  color: #533b2f;
}
.type-segment-btn[aria-pressed='true'] {
  background: #fffaf1;
  color: var(--site-navigation-orange, #b84f1a);
  font-weight: 700;
  box-shadow: 0 1px 4px rgb(106 77 51 / 12%);
}
.ending-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.filter-group-label {
  font-size: 12px;
  color: #8c7260;
  margin-right: 2px;
}
.type-segment-btn:focus-visible,
.tag-pill:focus-visible,
.filter-reset:focus-visible,
.mobile-filter-tab:focus-visible,
.sheet-tile:focus-visible,
.sheet-action-btn:focus-visible {
  outline: 2px solid var(--site-navigation-orange, #b84f1a);
  outline-offset: 2px;
}
.filter-meta {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
}
.filter-count {
  color: #8c7260;
  font-variant-numeric: tabular-nums;
}
.filter-reset {
  padding: 4px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #9e5736;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.filter-reset:hover {
  background: #efe1ce;
}
.filter-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.tag-pill {
  flex: 0 0 auto;
  padding: 5px 13px;
  border: 1px solid #e4d4be;
  border-radius: 999px;
  background: #fffaf1;
  color: #6b5040;
  font-size: 13px;
  line-height: 1.35;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}
.tag-pill:hover {
  background: #f5e8d6;
  border-color: #d7be9e;
  color: #4e372a;
}
.tag-pill[aria-pressed='true'] {
  background: var(--site-navigation-orange, #b84f1a);
  border-color: var(--site-navigation-orange, #b84f1a);
  color: #fffaf1;
  font-weight: 600;
  box-shadow: 0 2px 6px rgb(184 79 26 / 20%);
}
.tag-pill-skeleton {
  flex: 0 0 auto;
  width: 52px;
  height: 30px;
  border-radius: 999px;
}
.category-infinite {
  --work-status-color: #808773;
}

:global(
  .v-bottom-sheet > .v-bottom-sheet__content.v-overlay__content.category-filter-sheet-content
) {
  border-radius: 20px 20px 0 0;
  overflow: hidden;
  background: #fffaf1;
  box-shadow: 0 -8px 28px rgb(74 52 36 / 16%);
}
.filter-sheet {
  display: flex;
  flex-direction: column;
  max-height: 78dvh;
  background: #fffaf1;
  color: #533b2f;
}
.filter-sheet-handle {
  width: 36px;
  height: 4px;
  margin: 10px auto 2px;
  border-radius: 999px;
  background: #dfd0bc;
  flex-shrink: 0;
}
.filter-sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 16px 10px 20px;
  border-bottom: 1px solid #efe2d1;
  flex-shrink: 0;
}
.filter-sheet-title {
  font-size: 16px;
  font-weight: 700;
  color: #4a3328;
}
.filter-sheet-close {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: #8c7260;
  cursor: pointer;
}
.filter-sheet-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.sheet-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sheet-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
.sheet-section-title {
  font-size: 14px;
  font-weight: 700;
  color: #533b2f;
}
.sheet-section-hint {
  font-size: 12px;
  color: #9b8270;
}
.sheet-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.sheet-grid--3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.sheet-tile {
  min-width: 0;
  height: 36px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: #f4eadb;
  color: #5e4435;
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}
.sheet-tile[aria-pressed='true'] {
  background: #fce7d6;
  border-color: #e2a47a;
  color: var(--site-navigation-orange, #b84f1a);
  font-weight: 700;
}
.filter-sheet-footer {
  padding: 12px 18px calc(12px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid #efe2d1;
  background: #fffaf1;
  flex-shrink: 0;
}
.sheet-action-group {
  display: grid;
  grid-template-columns: 1fr 1fr;
  overflow: hidden;
  border-radius: 999px;
  border: 1px solid #d9bda0;
}
.sheet-action-btn {
  height: 42px;
  border: 0;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
.sheet-action-btn--reset {
  background: #fffaf1;
  color: #8c6a54;
}
.sheet-action-btn--confirm {
  background: var(--site-navigation-orange, #b84f1a);
  color: #fffaf1;
}

@media (max-width: 760px) {
  .category-results {
    --shelf-header-height: 0px;
  }
  .filter-inner {
    display: none;
  }
}
@media (min-width: 761px) {
  .mobile-filter-bar {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .type-segment-btn,
  .tag-pill,
  .sheet-tile {
    transition: none;
  }
}
</style>

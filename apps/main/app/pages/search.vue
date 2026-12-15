<script setup lang="ts">
import { ContentType } from '@moelian/contracts/common';
import type { PublicWorkListOutput } from '@moelian/contracts/public';

defineOptions({ name: 'WorkSearchPage' });

type SearchTab = 'all' | 'manga' | 'novel';

const tabs: Array<{ value: SearchTab; label: string }> = [
  { value: 'all', label: '漫画&小说' },
  { value: 'manga', label: '漫画' },
  { value: 'novel', label: '小说' },
];

const parseTab = (value: unknown): SearchTab => {
  const raw: unknown = Array.isArray(value) ? value[0] : value;
  return raw === 'manga' || raw === 'novel' ? raw : 'all';
};

const route = useRoute();
const router = useRouter();
const publicApi = usePublicApi();
const { isMobile } = useDevice();

const activeTab = computed<SearchTab>(() => parseTab(route.query.tab));
const activeKey = computed(() => {
  const raw = Array.isArray(route.query.key) ? route.query.key[0] : route.query.key;
  return (raw ?? '').trim();
});

const buildSearchQuery = (keyword: string, tab: SearchTab) => ({
  ...(keyword ? { key: keyword } : {}),
  ...(tab === 'all' ? {} : { tab }),
});

const clearSearch = () => {
  void router.replace({
    path: '/search',
    query: buildSearchQuery('', activeTab.value),
  });
};

const selectTab = (tab: SearchTab) => {
  if (tab === activeTab.value) return;
  void router.replace({
    path: '/search',
    query: buildSearchQuery(activeKey.value, tab),
  });
};

const selectedContentType = computed<ContentType | undefined>(() =>
  activeTab.value === 'manga'
    ? ContentType.Manga
    : activeTab.value === 'novel'
      ? ContentType.Novel
      : undefined,
);

const searchResetKey = computed(() => `${activeTab.value}:${activeKey.value}`);

const requestSearchPage = (page: number, signal?: AbortSignal): Promise<PublicWorkListOutput> => {
  const key = activeKey.value;
  if (!key) return Promise.resolve({ total: 0, items: [] });
  return fetchWorkPage(
    {
      page,
      contentType: selectedContentType.value,
      key,
      sortType: 'UPDATE',
    },
    signal,
  );
};

const {
  data: firstPage,
  pending: searchPending,
  status: searchStatus,
  error: searchError,
  refresh: refreshSearch,
} = await useAsyncData(
  () => `web-search:${searchResetKey.value}`,
  (_, { signal }) => requestSearchPage(1, signal),
  { lazy: true },
);

const searchLoading = computed(
  () => Boolean(activeKey.value) && (searchPending.value || searchStatus.value === 'idle'),
);

const {
  works: searchWorks,
  revision: searchRevision,
  loadMore,
} = useWorkPagination({
  firstPage,
  resetKey: searchResetKey,
  pending: searchPending,
  requestPage: requestSearchPage,
});

const totalResults = computed(() => firstPage.value?.total ?? 0);
const hasMultiplePages = computed(() => totalResults.value > (firstPage.value?.items.length ?? 0));

const showPopularManga = computed(
  () => !activeKey.value && (activeTab.value === 'all' || activeTab.value === 'manga'),
);
const showPopularNovel = computed(
  () => !activeKey.value && (activeTab.value === 'all' || activeTab.value === 'novel'),
);

const {
  data: popularMangaResponse,
  status: popularMangaStatus,
  error: popularMangaError,
  refresh: refreshPopularManga,
} = await useAsyncData(
  'search-popular-manga',
  () => publicApi.works.popular({ query: { contentType: ContentType.Manga, limit: 4 } }),
  { lazy: true, immediate: showPopularManga.value },
);

const {
  data: popularNovelResponse,
  status: popularNovelStatus,
  error: popularNovelError,
  refresh: refreshPopularNovel,
} = await useAsyncData(
  'search-popular-novel',
  () => publicApi.works.popular({ query: { contentType: ContentType.Novel, limit: 4 } }),
  { lazy: true, immediate: showPopularNovel.value },
);

watch(showPopularManga, (visible) => {
  if (visible && popularMangaStatus.value === 'idle') void refreshPopularManga();
});
watch(showPopularNovel, (visible) => {
  if (visible && popularNovelStatus.value === 'idle') void refreshPopularNovel();
});

const popularMangaWorks = computed(() => popularMangaResponse.value ?? []);
const popularNovelWorks = computed(() => popularNovelResponse.value ?? []);

const searchHomeReady = computed(() => {
  if (activeKey.value) return false;
  const mangaReady =
    !showPopularManga.value || (popularMangaStatus.value === 'success' && !popularMangaError.value);
  const novelReady =
    !showPopularNovel.value || (popularNovelStatus.value === 'success' && !popularNovelError.value);
  return mangaReady && novelReady;
});

useListViewAnalytics(() => {
  if (!searchHomeReady.value) return undefined;
  return {
    listType: 'search_home',
    deviceType: resolveDeviceType(isMobile.value),
    contentTypeFilter: activeTab.value,
  };
});

useSearchResultAnalytics(() => ({
  keyword: activeKey.value,
  tab: activeTab.value,
  resultCount: totalResults.value,
  ready:
    Boolean(activeKey.value) &&
    !searchLoading.value &&
    !searchError.value &&
    firstPage.value !== undefined,
}));

const handleSearchResultSelect = (workId: number, position: number) => {
  trackWorkCardClick({
    workId,
    sourceSlot: 'search_result',
    position,
    deviceType: resolveDeviceType(isMobile.value),
  });
};

const activeTabLabel = computed(
  () => tabs.find((item) => item.value === activeTab.value)?.label ?? '漫画&小说',
);

useSeoMeta({
  title: () => (activeKey.value ? `搜索「${activeKey.value}」 - moelian` : '站内搜索 - moelian'),
  description: () =>
    activeKey.value
      ? `在 moelian 搜索与「${activeKey.value}」相关的${activeTabLabel.value}作品。`
      : '在 moelian 按书名、作者或汉化组搜索漫画与小说，并浏览大家都在看的热门作品。',
});
</script>

<template>
  <div class="search-page" :class="{ 'search-page--mobile': isMobile }">
    <div class="search-tabs-bar">
      <div class="search-tabs" role="tablist" aria-label="搜索范围">
        <button
          v-for="tab in tabs"
          :key="tab.value"
          type="button"
          role="tab"
          class="search-tab"
          :class="{ 'search-tab--active': activeTab === tab.value }"
          :aria-selected="activeTab === tab.value"
          @click="selectTab(tab.value)"
        >
          <span>{{ tab.label }}</span>
        </button>
      </div>
    </div>

    <div class="search-container">
      <section v-if="activeKey" class="search-results-section" aria-label="搜索结果">
        <div class="search-paper">
          <div class="search-paper-header">
            <h1 class="search-paper-title">
              <img
                class="search-paper-orange"
                aria-hidden="true"
                :src="publicAssets.orangeLogo"
                alt=""
              />
              <span>搜索「{{ activeKey }}」</span>
            </h1>
            <span v-if="!searchLoading && !searchError" class="search-paper-count">
              共 {{ totalResults }} 部
            </span>
          </div>

          <div v-if="searchLoading" class="search-paper-list">
            <v-skeleton-loader
              type="list-item-avatar-three-line, list-item-avatar-three-line, list-item-avatar-three-line"
            />
          </div>
          <div v-else-if="searchError" class="search-empty-view">
            <NetworkErrorState
              :retrying="searchLoading"
              @retry="refreshSearch()"
              @home="clearSearch"
            />
          </div>
          <WorkInfiniteScroll
            v-else-if="searchWorks.length && hasMultiplePages"
            :revision="searchRevision"
            class="search-paper-list"
            @load="loadMore"
          >
            <WorkPaperItem
              v-for="(work, index) in searchWorks"
              :key="work.id"
              :work
              :show-type="activeTab === 'all'"
              @select="handleSearchResultSelect(work.id, index)"
            />
          </WorkInfiniteScroll>
          <div v-else-if="searchWorks.length" class="search-paper-list">
            <WorkPaperItem
              v-for="(work, index) in searchWorks"
              :key="work.id"
              :work
              :show-type="activeTab === 'all'"
              @select="handleSearchResultSelect(work.id, index)"
            />
          </div>
          <div v-else class="search-empty-view" role="status">
            <img :src="publicAssets.logo" alt="moelian" class="search-empty-logo" />
            <h2>暂时没有找到相关作品</h2>
            <p class="search-empty-detail">
              <span>试试换个关键词吧</span>
            </p>
            <div v-if="activeTab !== 'all'" class="search-state-actions">
              <v-btn variant="text" color="primary" @click="selectTab('all')">
                在漫画&amp;小说中搜索
              </v-btn>
            </div>
          </div>
        </div>
      </section>

      <section v-else class="search-trending-section" aria-label="大家都在看">
        <div
          class="search-trending-grid"
          :class="{ 'search-trending-grid--single': activeTab !== 'all' }"
        >
          <WorkRecommendations
            v-if="showPopularManga"
            :works="popularMangaWorks"
            content-type="manga"
            source-slot="search_page_popular"
            title="大家都在看 · 漫画"
            :heading="activeTab === 'all' ? '大家都在看 · 漫画' : '大家都在看'"
            :mobile="isMobile"
            :pending="popularMangaStatus === 'idle' || popularMangaStatus === 'pending'"
            :error="popularMangaError"
            @retry="refreshPopularManga()"
          />
          <WorkRecommendations
            v-if="showPopularNovel"
            :works="popularNovelWorks"
            content-type="novel"
            source-slot="search_page_popular"
            title="大家都在看 · 小说"
            :heading="activeTab === 'all' ? '大家都在看 · 小说' : '大家都在看'"
            :mobile="isMobile"
            :pending="popularNovelStatus === 'idle' || popularNovelStatus === 'pending'"
            :error="popularNovelError"
            @retry="refreshPopularNovel()"
          />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.search-page {
  min-height: calc(100vh - 64px);
  background: #f9f5ee;
  padding-bottom: 56px;
}

.search-tabs-bar {
  max-width: 960px;
  margin: 0 auto;
  padding: 12px 20px 0;
}

.search-tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  background: #fffdf8;
  border: 1px solid #ebe2d6;
  border-radius: 10px;
  box-shadow: 0 2px 10px rgba(108, 82, 57, 0.04);
}

.search-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 44px;
  padding: 0 12px;
  border: 0;
  background: transparent;
  color: #8c7665;
  font-size: 15px;
  font-weight: 500;
  cursor: pointer;
  transition: color 150ms ease;
}

.search-tab:hover {
  color: #5a463d;
}

.search-tab--active {
  color: #4f3a2f;
  font-weight: 600;
}

.search-tab--active::after {
  content: '';
  position: absolute;
  bottom: 5px;
  left: 50%;
  transform: translateX(-50%);
  width: 22px;
  height: 3px;
  border-radius: 999px;
  background: #df9462;
}

.search-tab:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: -2px;
}

.search-container {
  max-width: 960px;
  margin: 0 auto;
  padding: 20px 20px 0;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.search-paper {
  position: relative;
  margin-top: 8px;
  background: #fffdf8;
  border: 1px solid #ebe2d6;
  border-radius: 3px 10px 10px 3px;
  box-shadow: 2px 5px 14px rgba(108, 82, 57, 0.06);
}

.search-paper::before {
  content: '';
  position: absolute;
  top: -9px;
  left: 22px;
  width: 21px;
  height: 31px;
  background: #c3c6af;
  clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 80%, 0 100%);
}

.search-paper-header {
  padding: 30px 20px 14px;
  border-bottom: 1px solid #eee6da;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.search-paper-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  min-width: 0;
  font-family: 'Songti SC', 'STSong', serif;
  font-size: 17px;
  font-weight: 600;
  color: #765b46;
}

.search-paper-title > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.search-paper-orange {
  width: 18px;
  height: 24px;
  flex-shrink: 0;
}

.search-paper-count {
  flex-shrink: 0;
  font-size: 12px;
  color: #9b8674;
}

.search-paper-list {
  padding: 0 20px 8px;
}

.search-empty-view {
  min-height: 55vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 40px 20px;
  text-align: center;
  color: #858575;
}

.search-empty-logo {
  width: 150px;
  max-width: 50%;
  margin-bottom: 8px;
  opacity: 0.8;
}

.search-empty-view h2 {
  margin: 0;
  font-family: 'Songti SC', 'SimSun', serif;
  font-size: 22px;
  font-weight: 500;
  color: #70594b;
}

.search-empty-detail {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.search-state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

.search-trending-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
  align-items: start;
}

.search-trending-grid--single {
  grid-template-columns: minmax(0, 1fr);
}

@media (max-width: 760px) {
  .search-page {
    padding-bottom: 0;
  }
  .search-tabs-bar {
    max-width: none;
    padding: 0;
    background: #fffaf1;
    border-bottom: 1px solid #eee2d4;
  }
  .search-tabs {
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }
  .search-container {
    padding: 0;
    gap: 0;
  }
  .search-paper,
  .search-page :deep(.recommendation-paper) {
    margin-top: 0;
    border-inline: 0;
    border-top: 0;
    border-radius: 0;
    box-shadow: none;
  }
  .search-paper::before,
  .search-page :deep(.recommendation-paper::before) {
    top: 0;
    left: 16px;
    height: 24px;
  }
  .search-paper-header {
    padding: 28px 16px 12px;
  }
  .search-paper-list {
    padding: 0 16px 8px;
  }
  .search-trending-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .search-trending-grid :deep(.detail-right-panel + .detail-right-panel .recommendation-paper) {
    border-top: 1px solid #ebe2d6;
  }
}
</style>

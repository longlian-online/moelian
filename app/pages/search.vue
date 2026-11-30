<script setup lang="ts">
import type { WorkListRes } from '#shared/dto/web/work';
import { ContentType } from '~~/generated/prisma/browser';

defineOptions({ name: 'WorkSearchPage' });

type SearchTab = 'all' | 'manga' | 'novel';

const tabs: ReadonlyArray<{ value: SearchTab; label: string }> = [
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
const { isMobile } = useDevice();

const activeTab = computed<SearchTab>(() => parseTab(route.query.tab));
const activeKey = computed(() => {
  const raw = Array.isArray(route.query.key) ? route.query.key[0] : route.query.key;
  return (raw ?? '').trim();
});

const searchField = useTemplateRef<{ focus: () => void }>('searchField');
const searchInput = ref(activeKey.value);
watch(activeKey, (value) => {
  if (searchInput.value.trim() !== value) {
    searchInput.value = value;
  }
});

onMounted(async () => {
  if (isMobile && !activeKey.value) {
    await nextTick();
    searchField.value?.focus();
  }
});

const buildSearchQuery = (keyword: string, tab: SearchTab) => ({
  ...(keyword ? { key: keyword } : {}),
  ...(tab === 'all' ? {} : { tab }),
});

const submitSearch = () => {
  const keyword = searchInput.value.trim();
  if (keyword) trackSearchSubmit(keyword);
  void router.push({
    path: '/search',
    query: buildSearchQuery(keyword, activeTab.value),
  });
};

const clearSearch = () => {
  searchInput.value = '';
  void router.replace({
    path: '/search',
    query: buildSearchQuery('', activeTab.value),
  });
};

const selectTab = (tab: SearchTab) => {
  if (tab === activeTab.value) return;
  const keyword = searchInput.value.trim() || activeKey.value;
  void router.replace({
    path: '/search',
    query: buildSearchQuery(keyword, tab),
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

const requestSearchPage = (page: number, signal?: AbortSignal): Promise<WorkListRes> => {
  const key = activeKey.value;
  if (!key) return Promise.resolve({ total: 0, list: [] });
  return fetchWorkPage(
    {
      page,
      type: selectedContentType.value,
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

const {
  data: popularMangaResponse,
  pending: popularMangaPending,
  error: popularMangaError,
  refresh: refreshPopularManga,
} = await useApiFetch<WorkListRes>('/api/web/work/popular', {
  lazy: true,
  query: { type: ContentType.Manga, limit: 4 },
});

const {
  data: popularNovelResponse,
  pending: popularNovelPending,
  error: popularNovelError,
  refresh: refreshPopularNovel,
} = await useApiFetch<WorkListRes>('/api/web/work/popular', {
  lazy: true,
  query: { type: ContentType.Novel, limit: 4 },
});

const popularMangaWorks = computed(() => popularMangaResponse.value?.data?.list ?? []);
const popularNovelWorks = computed(() => popularNovelResponse.value?.data?.list ?? []);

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
    <div class="search-container">
      <section class="search-toolbar" aria-label="站内搜索">
        <form class="search-form" role="search" @submit.prevent="submitSearch">
          <v-text-field
            ref="searchField"
            v-model="searchInput"
            class="search-input"
            label="搜索书名、作者、汉化组"
            variant="outlined"
            density="comfortable"
            hide-details
            single-line
            clearable
            maxlength="100"
            @click:clear="clearSearch"
          >
            <template #append-inner>
              <v-btn
                type="submit"
                variant="text"
                size="small"
                class="search-submit-btn"
                @click.stop
              >
                搜索
              </v-btn>
            </template>
          </v-text-field>
        </form>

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
            {{ tab.label }}
          </button>
        </div>
      </section>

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

          <div class="search-paper-list">
            <v-skeleton-loader
              v-if="searchLoading"
              type="list-item-avatar-three-line, list-item-avatar-three-line, list-item-avatar-three-line"
            />
            <div v-else-if="searchError" class="search-state" role="status">
              <p>搜索结果加载失败，请稍后重试。</p>
              <v-btn variant="text" color="primary" @click="refreshSearch()">重试加载</v-btn>
            </div>
            <WorkInfiniteScroll
              v-else-if="searchWorks.length"
              :revision="searchRevision"
              @load="loadMore"
            >
              <WorkPaperItem
                v-for="work in searchWorks"
                :key="work.id"
                :work
                :show-type="activeTab === 'all'"
              />
            </WorkInfiniteScroll>
            <div v-else class="search-state" role="status">
              <p>没有找到与「{{ activeKey }}」相关的{{ activeTabLabel }}作品。</p>
              <div class="search-state-actions">
                <v-btn
                  v-if="activeTab !== 'all'"
                  variant="text"
                  color="primary"
                  @click="selectTab('all')"
                >
                  在漫画&amp;小说中搜索
                </v-btn>
                <v-btn variant="text" @click="clearSearch">清空搜索词</v-btn>
              </div>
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
            v-if="activeTab === 'all' || activeTab === 'manga'"
            :works="popularMangaWorks"
            content-type="manga"
            title="大家都在看 · 漫画"
            :heading="activeTab === 'all' ? '大家都在看 · 漫画' : '大家都在看'"
            :mobile="isMobile"
            :pending="popularMangaPending"
            :error="popularMangaError"
            @retry="refreshPopularManga()"
          />
          <WorkRecommendations
            v-if="activeTab === 'all' || activeTab === 'novel'"
            :works="popularNovelWorks"
            content-type="novel"
            title="大家都在看 · 小说"
            :heading="activeTab === 'all' ? '大家都在看 · 小说' : '大家都在看'"
            :mobile="isMobile"
            :pending="popularNovelPending"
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
  padding: 28px 20px 56px;
}

.search-container {
  max-width: 960px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.search-toolbar {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.search-form {
  width: 100%;
}

.search-input :deep(.v-field) {
  background: #fffdf8;
  border-radius: 12px;
  color: #654e40;
  font-size: 14px;
}

.search-input :deep(.v-field__outline) {
  --v-field-border-opacity: 0.24;
  color: #b49a83;
}

.search-submit-btn {
  color: #96745f;
  font-weight: 600;
}

.search-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.search-tab {
  min-height: 36px;
  padding: 0 18px;
  border: 1px solid #e5dacb;
  border-radius: 999px;
  background: #fffdf8;
  color: #7c6555;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.search-tab:hover {
  background: #f5ece1;
  color: #5a463d;
}

.search-tab--active {
  border-color: #d6a59a;
  background: #f5e7e2;
  color: #996866;
  font-weight: 600;
}

.search-tab:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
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

.search-state {
  padding: 36px 12px;
  text-align: center;
  color: #8f7967;
  font-size: 14px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.search-state p {
  margin: 0;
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
    padding: 16px 12px 40px;
  }
  .search-paper-header {
    padding: 28px 16px 12px;
  }
  .search-paper-list {
    padding: 0 16px 8px;
  }
  .search-trending-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
}
</style>

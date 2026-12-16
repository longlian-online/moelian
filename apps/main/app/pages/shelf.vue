<script setup lang="ts">
import type { UserShelfSort } from '@moelian/contracts/user';
import type { ShelfContentFilter } from '~/lib/shelf/format';

defineOptions({ name: 'UserShelfPage' });

const route = useRoute();
const router = useRouter();
const { isMobile: compact } = useDevice();
const authStore = useUserAuthStore();
const { user, loading: authLoading } = storeToRefs(authStore);
const { openDialog } = useUserAccountDialogStore();
const shelfStore = useUserShelfStore();
const {
  shelfItems,
  shelfTotal,
  shelfLoading,
  shelfLoadingMore,
  shelfError,
  shelfFilter,
  shelfSort,
  shelfHasMore,
  historyItems,
  historyTotal,
  historyLoading,
  historyLoadingMore,
  historyError,
  historyFilter,
  historyHasMore,
  mutating,
} = storeToRefs(shelfStore);
const { $tip } = useNuxtApp();

type ShelfTab = 'shelf' | 'history';

const activeTab = computed<ShelfTab>(() => (route.query.tab === 'history' ? 'history' : 'shelf'));
const isHistory = computed(() => activeTab.value === 'history');

const editing = ref(false);
const selectedIds = ref<Set<number>>(new Set());
const sortDialogOpen = ref(false);
const confirmDialogOpen = ref(false);
const confirmMode = ref<'shelf-batch' | 'history-batch' | 'history-clear'>('shelf-batch');

const filterOptions: Array<{ value: ShelfContentFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'Manga', label: '漫画' },
  { value: 'Novel', label: '小说' },
];

const currentFilter = computed<ShelfContentFilter>({
  get: () => (isHistory.value ? historyFilter.value : shelfFilter.value),
  set: (value) => {
    if (isHistory.value) {
      historyFilter.value = value;
    } else {
      shelfFilter.value = value;
    }
  },
});

const currentItems = computed(() =>
  isHistory.value
    ? historyItems.value.map((item) => item.work)
    : shelfItems.value.map((item) => item.work),
);

const currentLoading = computed(() =>
  isHistory.value ? historyLoading.value : shelfLoading.value,
);
const currentLoadingMore = computed(() =>
  isHistory.value ? historyLoadingMore.value : shelfLoadingMore.value,
);
const currentError = computed(() => (isHistory.value ? historyError.value : shelfError.value));
const currentHasMore = computed(() =>
  isHistory.value ? historyHasMore.value : shelfHasMore.value,
);
const currentTotal = computed(() => (isHistory.value ? historyTotal.value : shelfTotal.value));

const sortLabel = computed(() => {
  if (shelfSort.value === 'LAST_READ') return '最近阅读';
  if (shelfSort.value === 'UPDATED') return '最近更新';
  return '最近加入';
});

const allSelected = computed(
  () =>
    currentItems.value.length > 0 &&
    currentItems.value.every((work) => selectedIds.value.has(work.id)),
);

const resetEditing = () => {
  editing.value = false;
  selectedIds.value = new Set();
};

const switchTab = (tab: ShelfTab) => {
  if (activeTab.value === tab) return;
  resetEditing();
  void router.replace({ path: '/shelf', query: tab === 'history' ? { tab: 'history' } : {} });
};

const selectFilter = (filter: ShelfContentFilter) => {
  if (currentFilter.value === filter) return;
  currentFilter.value = filter;
  selectedIds.value = new Set();
  if (isHistory.value) {
    void shelfStore.fetchHistory();
  } else {
    void shelfStore.fetchShelf();
  }
};

const handleSelectSort = (sort: UserShelfSort) => {
  if (shelfSort.value === sort) return;
  shelfSort.value = sort;
  void shelfStore.fetchShelf();
};

const toggleEditing = () => {
  editing.value = !editing.value;
  selectedIds.value = new Set();
};

const toggleSelect = (workId: number) => {
  const next = new Set(selectedIds.value);
  if (next.has(workId)) {
    next.delete(workId);
  } else {
    next.add(workId);
  }
  selectedIds.value = next;
};

const toggleSelectAll = () => {
  if (allSelected.value) {
    selectedIds.value = new Set();
    return;
  }
  selectedIds.value = new Set(currentItems.value.map((work) => work.id));
};

const openBatchConfirm = () => {
  if (selectedIds.value.size === 0) return;
  confirmMode.value = isHistory.value ? 'history-batch' : 'shelf-batch';
  confirmDialogOpen.value = true;
};

const openClearHistoryConfirm = () => {
  if (historyTotal.value === 0) return;
  confirmMode.value = 'history-clear';
  confirmDialogOpen.value = true;
};

const confirmTitle = computed(() => {
  if (confirmMode.value === 'history-clear') return '清空全部历史？';
  if (confirmMode.value === 'history-batch') return '删除阅读记录？';
  return '移出书架？';
});

const confirmActionText = computed(() => {
  if (confirmMode.value === 'history-clear') return '确认清空';
  if (confirmMode.value === 'history-batch') return '确认删除';
  return '确认移出';
});

const confirmMessage = computed(() => {
  if (confirmMode.value === 'history-clear') {
    return '将删除全部漫画和小说的阅读记录及进度，书架中的作品会保留。';
  }
  const count = selectedIds.value.size;
  if (confirmMode.value === 'history-batch') {
    return `将删除已选 ${count} 部作品的阅读记录及进度，书架中的作品会保留。`;
  }
  return `将已选 ${count} 部作品移出书架，阅读记录和进度会保留。`;
});

const handleConfirm = async () => {
  if (mutating.value) return;
  const ids = [...selectedIds.value];
  try {
    if (confirmMode.value === 'history-clear') {
      await shelfStore.clearHistory();
      $tip('已清空全部阅读记录', { color: 'info' });
    } else if (confirmMode.value === 'history-batch') {
      await shelfStore.batchRemoveHistory(ids);
      $tip('已删除阅读记录', { color: 'info' });
    } else {
      await shelfStore.batchRemoveShelf(ids);
      $tip('已移出书架，阅读记录已保留', { color: 'info' });
    }
    confirmDialogOpen.value = false;
    resetEditing();
  } catch (error: unknown) {
    $tip(resolveOrpcErrorMessage(error, '操作失败，请重试'), { color: 'error' });
  }
};

const loadCurrentTab = async () => {
  if (!user.value) return;
  if (isHistory.value) {
    await shelfStore.fetchHistory();
  } else {
    await shelfStore.fetchShelf();
  }
};

const loadMore = () => {
  if (isHistory.value) {
    void shelfStore.fetchHistory({ append: true });
  } else {
    void shelfStore.fetchShelf({ append: true });
  }
};

onMounted(() => {
  watch(
    [() => user.value?.id ?? null, activeTab],
    async ([userId]) => {
      resetEditing();
      if (userId === null) return;
      await shelfStore.mergeLocalProgressIfNeeded();
      await loadCurrentTab();
    },
    { immediate: true },
  );
});

useSeoMeta({
  title: () => `${isHistory.value ? '历史' : '书架'} - ${siteMeta.name}`,
  robots: 'noindex, follow',
});
</script>

<template>
  <div class="shelf-page" :class="{ 'shelf-page--editing': editing }">
    <section class="shelf-head">
      <div class="shelf-tabs" role="tablist" aria-label="书架与历史切换">
        <button
          type="button"
          role="tab"
          class="shelf-tab"
          :class="{ 'shelf-tab--active': !isHistory }"
          :aria-selected="!isHistory"
          @click="switchTab('shelf')"
        >
          书架
        </button>
        <button
          type="button"
          role="tab"
          class="shelf-tab"
          :class="{ 'shelf-tab--active': isHistory }"
          :aria-selected="isHistory"
          @click="switchTab('history')"
        >
          历史
        </button>
      </div>
    </section>

    <div v-if="user" class="shelf-tools">
      <div class="shelf-chips" role="group" aria-label="按媒介筛选">
        <button
          v-for="opt in filterOptions"
          :key="opt.value"
          type="button"
          class="shelf-chip"
          :class="{ 'shelf-chip--active': currentFilter === opt.value }"
          :aria-pressed="currentFilter === opt.value"
          @click="selectFilter(opt.value)"
        >
          {{ opt.label }}
        </button>
      </div>

      <div class="shelf-actions">
        <button
          v-if="isHistory"
          type="button"
          class="shelf-action-btn"
          :disabled="historyTotal === 0 || mutating"
          @click="openClearHistoryConfirm"
        >
          <v-icon icon="mdi-trash-can-outline" size="16" aria-hidden="true" />
          <span>清空历史</span>
        </button>
        <button v-else type="button" class="shelf-action-btn" @click="sortDialogOpen = true">
          <v-icon icon="mdi-sort" size="17" aria-hidden="true" />
          <span>{{ sortLabel }}</span>
          <v-icon icon="mdi-chevron-down" size="16" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="shelf-action-btn"
          :class="{ 'shelf-action-btn--active': editing }"
          :disabled="currentItems.length === 0 && !editing"
          :aria-pressed="editing"
          @click="toggleEditing"
        >
          <v-icon
            :icon="editing ? 'mdi-check' : 'mdi-square-edit-outline'"
            size="16"
            aria-hidden="true"
          />
          <span>{{ editing ? '完成' : '管理' }}</span>
        </button>
      </div>
    </div>

    <ClientOnly>
      <div v-if="authLoading" class="shelf-loading-box">
        <v-progress-circular indeterminate color="#c47c4e" size="32" />
      </div>

      <section v-else-if="!user" class="shelf-guest-card">
        <img :src="publicAssets.artworks[2]" alt="" class="shelf-empty-art" />
        <h2 class="shelf-empty-title">登录后开启云端书架与阅读历史</h2>
        <p class="shelf-empty-desc">
          收藏喜欢的漫画与小说，跨设备同步阅读进度；本地已读记录登录后会自动合并。
        </p>
        <button type="button" class="shelf-primary-btn" @click="openDialog('login')">
          立即登录
        </button>
      </section>

      <div v-else-if="currentLoading" class="shelf-loading-box">
        <v-progress-circular indeterminate color="#c47c4e" size="32" />
      </div>

      <section v-else-if="currentError" class="shelf-empty-box">
        <img :src="publicAssets.artworks[2]" alt="" class="shelf-empty-art" />
        <h2 class="shelf-empty-title">{{ currentError }}</h2>
        <button type="button" class="shelf-primary-btn" @click="loadCurrentTab">重新加载</button>
      </section>

      <template v-else-if="currentItems.length > 0">
        <UserHistoryList
          v-if="isHistory"
          :items="historyItems"
          :editing
          :selected-ids
          @select:toggle="toggleSelect"
        />
        <UserShelfGrid
          v-else
          :items="shelfItems"
          :editing
          :selected-ids
          :compact
          @select:toggle="toggleSelect"
        />

        <div v-if="currentHasMore" class="shelf-load-more">
          <button
            type="button"
            class="shelf-more-btn"
            :disabled="currentLoadingMore"
            @click="loadMore"
          >
            {{
              currentLoadingMore
                ? '加载中…'
                : `加载更多（${currentItems.length} / ${currentTotal}）`
            }}
          </button>
        </div>
      </template>

      <section v-else class="shelf-empty-box">
        <img :src="publicAssets.artworks[2]" alt="" class="shelf-empty-art" />
        <h2 class="shelf-empty-title">
          {{
            isHistory
              ? `暂无${currentFilter === 'all' ? '' : currentFilter === 'Manga' ? '漫画' : '小说'}阅读记录`
              : `书架里还没有${currentFilter === 'all' ? '作品' : currentFilter === 'Manga' ? '漫画' : '小说'}`
          }}
        </h2>
        <NuxtLink v-if="currentFilter === 'all'" to="/manga" class="shelf-primary-btn">
          去逛逛
        </NuxtLink>
        <button v-else type="button" class="shelf-primary-btn" @click="selectFilter('all')">
          查看全部
        </button>
      </section>

      <template #fallback>
        <div class="shelf-loading-box">
          <v-progress-circular indeterminate color="#c47c4e" size="32" />
        </div>
      </template>
    </ClientOnly>

    <div v-if="editing && user" class="shelf-bulk-bar">
      <button type="button" class="shelf-bulk-select" @click="toggleSelectAll">
        {{ allSelected ? '取消全选' : '全选' }}
      </button>
      <button
        type="button"
        class="shelf-bulk-danger"
        :disabled="selectedIds.size === 0 || mutating"
        @click="openBatchConfirm"
      >
        {{ `${isHistory ? '删除' : '移出书架'}（${selectedIds.size}）` }}
      </button>
    </div>

    <UserShelfDialogs
      v-model:sort-open="sortDialogOpen"
      v-model:confirm-open="confirmDialogOpen"
      :current-sort="shelfSort"
      :confirm-title
      :confirm-message
      :confirm-action-text
      :busy="mutating"
      @sort:select="handleSelectSort"
      @confirm="handleConfirm"
    />
  </div>
</template>

<style scoped>
.shelf-page {
  min-height: calc(100svh - 120px);
  background: #f9f5ee;
  color: #503a30;
}

.shelf-page--editing {
  padding-bottom: 72px;
}

.shelf-head,
.shelf-tools {
  max-width: 1220px;
  margin-inline: auto;
  padding-inline: 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.shelf-head {
  height: 76px;
}

.shelf-tabs {
  display: flex;
  align-items: center;
  gap: 30px;
}

.shelf-tab {
  position: relative;
  height: 52px;
  padding: 0;
  border: 0;
  background: transparent;
  font-size: 21px;
  font-weight: 500;
  color: #957d6c;
  letter-spacing: 0.02em;
  cursor: pointer;
}

.shelf-tab--active {
  font-size: 24px;
  font-weight: 700;
  color: #503a30;
}

.shelf-tab--active::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 30px;
  height: 4px;
  border-radius: 6px;
  background: #ed9363;
}

.shelf-tools {
  padding-bottom: 16px;
  gap: 12px;
  flex-wrap: wrap;
}

.shelf-chips {
  display: flex;
  align-items: center;
  gap: 7px;
}

.shelf-chip {
  height: 34px;
  padding: 0 17px;
  border: 0;
  border-radius: 18px;
  background: transparent;
  color: #816856;
  font-size: 14px;
  cursor: pointer;
}

.shelf-chip--active {
  background: #f5e3da;
  color: #a24d37;
  font-weight: 600;
}

.shelf-actions {
  display: flex;
  align-items: center;
  gap: 18px;
}

.shelf-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 36px;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: #735545;
  font-size: 14px;
  cursor: pointer;
}

.shelf-action-btn--active {
  color: #a24d37;
  font-weight: 600;
}

.shelf-action-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.shelf-loading-box {
  display: flex;
  justify-content: center;
  padding: 14vh 16px;
}

.shelf-guest-card,
.shelf-empty-box {
  max-width: 460px;
  margin: 6vh auto 0;
  padding: 36px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 14px;
}

.shelf-guest-card {
  background: #fffdf8;
  border: 1px solid #ece3d5;
  border-radius: 20px;
  box-shadow: 0 4px 20px rgb(111 81 55 / 6%);
}

.shelf-empty-art {
  width: 96px;
  height: 96px;
  object-fit: contain;
  opacity: 0.85;
}

.shelf-empty-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: #503a30;
}

.shelf-empty-desc {
  margin: 0;
  font-size: 14px;
  line-height: 1.65;
  color: #856753;
}

.shelf-primary-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 132px;
  height: 40px;
  padding: 0 22px;
  border: 0;
  border-radius: 20px;
  background: #ae604e;
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}

.shelf-primary-btn:hover {
  filter: brightness(1.06);
}

.shelf-load-more {
  display: flex;
  justify-content: center;
  padding: 20px 16px 28px;
}

.shelf-more-btn {
  height: 38px;
  padding: 0 22px;
  border: 1px solid #e2d3c0;
  border-radius: 19px;
  background: #fffdf8;
  color: #7a5c47;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}

.shelf-bulk-bar {
  position: fixed;
  inset: auto 0 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px max(18px, calc((100% - 1164px) / 2)) calc(12px + env(safe-area-inset-bottom));
  background: #fffaf2;
  border-top: 1px solid #e9dece;
  box-shadow: 0 -4px 20px rgb(111 81 55 / 8%);
}

.shelf-bulk-select {
  border: 0;
  background: transparent;
  color: #735545;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  padding: 6px 8px;
}

.shelf-bulk-danger {
  border: 0;
  border-radius: 18px;
  padding: 8px 20px;
  background: #b14d4d;
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.shelf-bulk-danger:disabled {
  opacity: 0.45;
  cursor: default;
}

@media (max-width: 680px) {
  .shelf-head,
  .shelf-tools {
    padding-inline: 16px;
  }
  .shelf-head {
    height: 62px;
  }
  .shelf-tabs {
    gap: 22px;
  }
  .shelf-tab {
    font-size: 18px;
    height: 46px;
  }
  .shelf-tab--active {
    font-size: 22px;
  }
  .shelf-chip {
    height: 30px;
    padding: 0 14px;
    font-size: 13px;
  }
  .shelf-actions {
    gap: 12px;
  }
}
</style>

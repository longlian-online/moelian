<script setup lang="ts">
import { ContentType } from '@moelian/contracts/common';
import { UserShelfSort } from '@moelian/contracts/user';
import { resolveShelfTabLocation } from '~/lib/shelf/format';
import type { ShelfContentFilter, ShelfTab } from '~/lib/shelf/format';

defineOptions({ name: 'UserShelfPage' });
definePageMeta({ layoutClass: 'shelf-layout' });
defineRouteRules({
  ssr: false,
  headers: {
    'cache-control': 'public, max-age=0, s-maxage=300',
    'x-robots-tag': 'noindex, follow',
  },
});

const FILTER_OPTIONS: Array<{ value: ShelfContentFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: ContentType.Manga, label: '漫画' },
  { value: ContentType.Novel, label: '小说' },
];

const SORT_OPTIONS: Array<{ value: UserShelfSort; title: string }> = [
  { value: UserShelfSort.SAVED_AT, title: '最近加入' },
  { value: UserShelfSort.LAST_READ, title: '最近阅读' },
  { value: UserShelfSort.UPDATED, title: '最近更新' },
];

const SORT_MENU_LIST_PROPS = {
  bgColor: '#fffdf8',
  baseColor: '#503a30',
  color: '#ab6254',
  density: 'compact' as const,
  class: 'shelf-sort-menu-list',
};

const route = useRoute();
const { isMobile: compact } = useDevice();
const authStore = useUserAuthStore();
const { user, loading: authLoading, hydrated: authHydrated } = storeToRefs(authStore);
const { openDialog } = useUserAccountDialogStore();
const shelfStore = useUserShelfStore();
const {
  shelfItems,
  shelfPage,
  shelfPageCount,
  shelfLoading,
  shelfLoaded,
  shelfError,
  shelfFilter,
  shelfSort,
  historyItems,
  historyPage,
  historyPageCount,
  historyLoading,
  historyLoaded,
  historyError,
  historyFilter,
  mutating,
} = storeToRefs(shelfStore);
const tip = useTip();

const activeTab = computed<ShelfTab>(() => (route.query.tab === 'history' ? 'history' : 'shelf'));
const isHistory = computed(() => activeTab.value === 'history');

const editing = ref(false);
const sortDrawerOpen = ref(false);
const confirmDialogOpen = ref(false);
const confirmTab = ref<ShelfTab>('shelf');

const tabState = computed(() =>
  isHistory.value
    ? {
        title: '历史',
        bulkLabel: '删除',
        workIds: historyItems.value.map((item) => item.work.id),
        loading: historyLoading.value,
        loaded: historyLoaded.value,
        error: historyError.value,
        page: historyPage.value,
        pageCount: historyPageCount.value,
        fetch: (page: number) => shelfStore.fetchHistory(page),
      }
    : {
        title: '书架',
        bulkLabel: '移出书架',
        workIds: shelfItems.value.map((item) => item.work.id),
        loading: shelfLoading.value,
        loaded: shelfLoaded.value,
        error: shelfError.value,
        page: shelfPage.value,
        pageCount: shelfPageCount.value,
        fetch: (page: number) => shelfStore.fetchShelf(page),
      },
);

const showInitialLoading = computed(() => !tabState.value.loaded && !tabState.value.error);
const isRefreshing = computed(() => tabState.value.loading && tabState.value.loaded);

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

const visibleIds = computed(() => tabState.value.workIds);
const bulkDisabled = computed(
  () => tabState.value.loading || Boolean(tabState.value.error) || visibleIds.value.length === 0,
);

const {
  selectedIds,
  allSelected,
  toggle: toggleSelect,
  toggleAll: toggleSelectAll,
  clear: clearSelection,
} = useVisibleSelection(visibleIds, bulkDisabled);

const sortLabel = computed(
  () => SORT_OPTIONS.find((opt) => opt.value === shelfSort.value)?.title ?? '最近加入',
);

const emptyTitle = computed(() => {
  const filterLabel =
    currentFilter.value === 'all'
      ? ''
      : (FILTER_OPTIONS.find((opt) => opt.value === currentFilter.value)?.label ?? '');
  return isHistory.value ? `暂无${filterLabel}阅读记录` : `书架里还没有${filterLabel || '作品'}`;
});

const displayedEmpty = useSettledValue(
  () => ({
    tab: activeTab.value,
    title: emptyTitle.value,
    filter: currentFilter.value,
  }),
  (current) => isRefreshing.value && current.tab === activeTab.value,
);

const confirmCopy = computed(() => {
  const count = selectedIds.value.size;
  if (confirmTab.value === 'history') {
    return {
      title: '删除阅读记录？',
      actionText: '确认删除',
      message: `将删除已选 ${count} 部作品的阅读记录及进度，书架中的作品会保留。`,
    };
  }
  return {
    title: '移出书架？',
    actionText: '确认移出',
    message: `将已选 ${count} 部作品移出书架，阅读记录和进度会保留。`,
  };
});

const resetEditing = () => {
  editing.value = false;
  sortDrawerOpen.value = false;
  confirmDialogOpen.value = false;
  clearSelection();
};

const switchTab = (tab: ShelfTab) => {
  if (activeTab.value === tab) return;
  resetEditing();
  void navigateTo(resolveShelfTabLocation(tab), { replace: true });
};

const selectFilter = (filter: ShelfContentFilter) => {
  sortDrawerOpen.value = false;
  if (currentFilter.value === filter) return;
  currentFilter.value = filter;
  clearSelection();
  void tabState.value.fetch(1);
};

const handleSelectSort = (sort: UserShelfSort) => {
  sortDrawerOpen.value = false;
  if (shelfSort.value === sort) return;
  shelfSort.value = sort;
  clearSelection();
  void shelfStore.fetchShelf(1);
};

const handlePageChange = (page: number) => {
  sortDrawerOpen.value = false;
  if (page === tabState.value.page) return;
  clearSelection();
  void tabState.value.fetch(page);
  if (import.meta.client) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
};

const toggleEditing = () => {
  if (!editing.value && bulkDisabled.value) return;
  sortDrawerOpen.value = false;
  editing.value = !editing.value;
  clearSelection();
};

const openBatchConfirm = () => {
  if (bulkDisabled.value || selectedIds.value.size === 0) return;
  confirmTab.value = activeTab.value;
  confirmDialogOpen.value = true;
};

const handleConfirm = async () => {
  if (mutating.value || bulkDisabled.value) return;
  const ids = [...selectedIds.value];
  if (ids.length === 0) {
    confirmDialogOpen.value = false;
    return;
  }
  try {
    if (confirmTab.value === 'history') {
      await shelfStore.batchRemoveHistory(ids);
      tip.info('已删除阅读记录');
    } else {
      await shelfStore.batchRemoveShelf(ids);
      tip.info('已移出书架，阅读记录已保留');
    }
    resetEditing();
  } catch (error: unknown) {
    tip.error(resolveOrpcErrorMessage(error, '操作失败，请重试'));
  }
};

const loadCurrentTab = async () => {
  if (!user.value) return;
  await tabState.value.fetch(tabState.value.page);
};

onMounted(() => {
  watch(
    [() => user.value?.id ?? null, activeTab],
    async ([userId]) => {
      resetEditing();
      if (userId === null) return;
      await loadCurrentTab();
    },
    { immediate: true },
  );
});

useSeoMeta({
  title: () => `${tabState.value.title} - ${siteMeta.name}`,
  robots: 'noindex, follow',
});
</script>

<template>
  <div class="shelf-page" :class="{ 'shelf-page--editing': editing }">
    <section v-if="user" class="shelf-head">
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

      <div class="shelf-chips" role="group" aria-label="按媒介筛选">
        <button
          v-for="opt in FILTER_OPTIONS"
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

      <div v-if="!isHistory" class="shelf-sort">
        <button
          v-if="compact"
          type="button"
          class="shelf-action-btn"
          :class="{ 'shelf-action-btn--active': sortDrawerOpen }"
          :aria-expanded="sortDrawerOpen"
          @click="sortDrawerOpen = !sortDrawerOpen"
        >
          <VIcon icon="mdi:sort" size="17" aria-hidden="true" />
          <span>{{ sortLabel }}</span>
          <VIcon
            icon="mdi:chevron-down"
            size="16"
            aria-hidden="true"
            class="shelf-sort-chevron"
            :class="{ 'shelf-sort-chevron--open': sortDrawerOpen }"
          />
        </button>
        <VSelect
          v-else
          :model-value="shelfSort"
          :items="SORT_OPTIONS"
          item-title="title"
          item-value="value"
          aria-label="书架排序"
          variant="outlined"
          density="compact"
          hide-details
          class="shelf-sort-select"
          :list-props="SORT_MENU_LIST_PROPS"
          @update:model-value="handleSelectSort"
        />
      </div>

      <button
        type="button"
        class="shelf-action-btn shelf-manage-btn"
        :class="{ 'shelf-action-btn--active': editing }"
        :disabled="bulkDisabled && !editing"
        :aria-pressed="editing"
        @click="toggleEditing"
      >
        <VIcon
          :icon="editing ? 'mdi:check' : 'mdi:square-edit-outline'"
          size="16"
          aria-hidden="true"
        />
        <span>{{ editing ? '完成' : '管理' }}</span>
      </button>
    </section>

    <div class="shelf-body" :class="{ 'shelf-body--compact': compact }">
      <ShelfSortDrawer
        v-if="!isHistory && user"
        v-model:open="sortDrawerOpen"
        :model-value="shelfSort"
        :options="SORT_OPTIONS"
        :compact
        @select="handleSelectSort"
      />

      <ClientOnly>
        <div v-if="authLoading || !authHydrated" class="shelf-loading-box">
          <VProgressCircular indeterminate color="#c47c4e" size="32" />
        </div>

        <EmptyState
          v-else-if="!user"
          :title="isHistory ? '登录后查看历史' : '登录后使用书架'"
          description="同步收藏与阅读进度"
          action-label="立即登录"
          @action="openDialog('login')"
        />

        <div v-else-if="showInitialLoading" class="shelf-loading-box">
          <VProgressCircular indeterminate color="#c47c4e" size="32" />
        </div>

        <NetworkErrorState
          v-else-if="tabState.error"
          :message="tabState.error"
          :retrying="tabState.loading"
          home-label="返回漫画书架"
          @retry="loadCurrentTab"
          @home="navigateTo('/manga')"
        />

        <div
          v-else-if="visibleIds.length > 0"
          class="shelf-content moelian-refresh-fade"
          :class="{ 'moelian-refresh-fade--active': isRefreshing }"
          :aria-busy="isRefreshing"
        >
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

          <nav v-if="tabState.pageCount > 1" class="shelf-pagination" aria-label="分页导航">
            <VPagination
              :model-value="tabState.page"
              :length="tabState.pageCount"
              :total-visible="compact ? 5 : 7"
              density="comfortable"
              rounded="circle"
              active-color="#ae604e"
              color="#7a5c47"
              @update:model-value="handlePageChange"
            />
          </nav>
        </div>

        <EmptyState
          v-else
          class="moelian-refresh-fade"
          :class="{ 'moelian-refresh-fade--active': isRefreshing }"
          :aria-busy="isRefreshing"
          :title="displayedEmpty.title"
          :action-label="displayedEmpty.filter === 'all' ? '去逛逛' : '查看全部'"
          :action-to="displayedEmpty.filter === 'all' ? '/manga' : undefined"
          @action="selectFilter('all')"
        />

        <template #fallback>
          <div class="shelf-loading-box">
            <VProgressCircular indeterminate color="#c47c4e" size="32" />
          </div>
        </template>
      </ClientOnly>
    </div>

    <div v-if="editing && user" class="shelf-bulk-bar">
      <button
        type="button"
        class="shelf-bulk-select"
        :disabled="bulkDisabled || mutating"
        @click="toggleSelectAll"
      >
        {{ allSelected ? '取消全选' : '全选' }}
      </button>
      <button
        type="button"
        class="shelf-bulk-danger"
        :disabled="bulkDisabled || selectedIds.size === 0 || mutating"
        @click="openBatchConfirm"
      >
        {{ `${tabState.bulkLabel}（${selectedIds.size}）` }}
      </button>
    </div>

    <UserShelfConfirmDialog
      v-model="confirmDialogOpen"
      :title="confirmCopy.title"
      :message="confirmCopy.message"
      :action-text="confirmCopy.actionText"
      :busy="mutating"
      @confirm="handleConfirm"
    />
  </div>
</template>

<style scoped>
.shelf-page {
  min-height: calc(100svh - 64px);
  display: flex;
  flex-direction: column;
  background: #f9f5ee;
  color: #503a30;
}

.shelf-page--editing {
  padding-bottom: var(--shelf-bulk-bar-space);
}

.shelf-head {
  position: relative;
  z-index: 28;
  width: 100%;
  max-width: 1220px;
  margin-inline: auto;
  padding: 14px 28px 16px;
  background: #f9f5ee;
  display: flex;
  align-items: center;
  gap: 14px 18px;
}

.shelf-tabs {
  display: flex;
  align-items: center;
  gap: 30px;
  flex: none;
  margin-right: auto;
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

.shelf-sort {
  display: flex;
  align-items: center;
  flex: none;
}

.shelf-body {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
}

.shelf-body--compact {
  --shelf-header-height: 0px;
}

.shelf-body :deep(.shelf-display) {
  flex: 1;
  display: flex;
  flex-direction: column;
}

.shelf-body :deep(.bookshelf) {
  flex: 1;
  width: 100%;
}

.shelf-content {
  flex: 1;
  display: flex;
  flex-direction: column;
}

.shelf-sort-chevron {
  transition: transform 180ms ease;
}

.shelf-sort-chevron--open {
  transform: rotate(180deg);
}

@media (prefers-reduced-motion: reduce) {
  .shelf-sort-chevron {
    transition: none;
  }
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

.shelf-manage-btn {
  flex: none;
}

.shelf-sort-select {
  width: 128px;
  flex: none;
}

.shelf-sort-select :deep(.v-field) {
  border-radius: 18px;
  background: #fffdf8;
  color: #735545;
  font-size: 13px;
  --v-field-padding-start: 12px;
  --v-field-padding-end: 6px;
}

.shelf-sort-select :deep(.v-field__outline) {
  color: #e2d3c0;
}

.shelf-sort-select :deep(.v-field__input) {
  min-height: 34px;
  padding-top: 0;
  padding-bottom: 0;
  align-items: center;
}

.shelf-sort-select :deep(.v-select__selection-text) {
  font-size: 13px;
  color: #735545;
}

:global(.shelf-sort-menu-list.v-list) {
  padding-block: 0;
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
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px 8vh;
}

.shelf-pagination {
  display: flex;
  justify-content: center;
  padding: 20px 16px 32px;
}

.shelf-bulk-bar {
  position: fixed;
  inset: auto 0 var(--site-bottom-nav-offset, env(safe-area-inset-bottom, 0px));
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px max(18px, calc((100% - 1164px) / 2));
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

.shelf-bulk-select:disabled {
  opacity: 0.45;
  cursor: default;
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

@media (max-width: 760px) {
  .shelf-page {
    min-height: calc(100svh - 56px);
  }
  .shelf-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'tabs manage'
      'chips sort';
    align-items: center;
    gap: 10px 12px;
    padding: 10px 16px 14px;
  }
  .shelf-tabs {
    grid-area: tabs;
    margin-right: 0;
    gap: 22px;
  }
  .shelf-chips {
    grid-area: chips;
  }
  .shelf-sort {
    grid-area: sort;
    justify-self: end;
  }
  .shelf-manage-btn {
    grid-area: manage;
    justify-self: end;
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
}
</style>

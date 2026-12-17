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
  shelfPage,
  shelfPageCount,
  shelfLoading,
  shelfError,
  shelfFilter,
  shelfSort,
  historyItems,
  historyPage,
  historyPageCount,
  historyLoading,
  historyError,
  historyFilter,
  mutating,
} = storeToRefs(shelfStore);
const { $tip } = useNuxtApp();

type ShelfTab = 'shelf' | 'history';

const activeTab = computed<ShelfTab>(() => (route.query.tab === 'history' ? 'history' : 'shelf'));
const isHistory = computed(() => activeTab.value === 'history');

const editing = ref(false);
const selectedIds = ref<Set<number>>(new Set());
const sortDrawerOpen = ref(false);
const confirmDialogOpen = ref(false);
const confirmMode = ref<'shelf-batch' | 'history-batch'>('shelf-batch');

const filterOptions: Array<{ value: ShelfContentFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'Manga', label: '漫画' },
  { value: 'Novel', label: '小说' },
];

const sortOptions: Array<{ value: UserShelfSort; title: string }> = [
  { value: 'SAVED_AT', title: '最近加入' },
  { value: 'LAST_READ', title: '最近阅读' },
  { value: 'UPDATED', title: '最近更新' },
];

const sortMenuListProps = {
  bgColor: '#fffdf8',
  baseColor: '#503a30',
  color: '#ab6254',
  density: 'compact' as const,
};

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
const currentError = computed(() => (isHistory.value ? historyError.value : shelfError.value));
const currentPage = computed(() => (isHistory.value ? historyPage.value : shelfPage.value));
const currentPageCount = computed(() =>
  isHistory.value ? historyPageCount.value : shelfPageCount.value,
);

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
  sortDrawerOpen.value = false;
  selectedIds.value = new Set();
};

const switchTab = (tab: ShelfTab) => {
  if (activeTab.value === tab) return;
  resetEditing();
  void router.replace({ path: '/shelf', query: tab === 'history' ? { tab: 'history' } : {} });
};

const selectFilter = (filter: ShelfContentFilter) => {
  sortDrawerOpen.value = false;
  if (currentFilter.value === filter) return;
  currentFilter.value = filter;
  selectedIds.value = new Set();
  if (isHistory.value) {
    void shelfStore.fetchHistory(1);
  } else {
    void shelfStore.fetchShelf(1);
  }
};

const handleSelectSort = (sort: UserShelfSort) => {
  sortDrawerOpen.value = false;
  if (shelfSort.value === sort) return;
  shelfSort.value = sort;
  selectedIds.value = new Set();
  void shelfStore.fetchShelf(1);
};

const handlePageChange = (page: number) => {
  sortDrawerOpen.value = false;
  if (page === currentPage.value) return;
  selectedIds.value = new Set();
  if (isHistory.value) {
    void shelfStore.fetchHistory(page);
  } else {
    void shelfStore.fetchShelf(page);
  }
  if (import.meta.client) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
};

const toggleEditing = () => {
  sortDrawerOpen.value = false;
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

const confirmTitle = computed(() =>
  confirmMode.value === 'history-batch' ? '删除阅读记录？' : '移出书架？',
);

const confirmActionText = computed(() =>
  confirmMode.value === 'history-batch' ? '确认删除' : '确认移出',
);

const confirmMessage = computed(() => {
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
    if (confirmMode.value === 'history-batch') {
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
    await shelfStore.fetchHistory(1);
  } else {
    await shelfStore.fetchShelf(1);
  }
};

const handleWindowKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && sortDrawerOpen.value) {
    sortDrawerOpen.value = false;
  }
};

onMounted(() => {
  window.addEventListener('keydown', handleWindowKeydown);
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
  watch(compact, (isCompact) => {
    if (!isCompact) {
      sortDrawerOpen.value = false;
    }
  });
});

onBeforeUnmount(() => {
  if (import.meta.client) {
    window.removeEventListener('keydown', handleWindowKeydown);
  }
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
        <template v-if="!isHistory">
          <button
            v-if="compact"
            type="button"
            class="shelf-action-btn"
            :class="{ 'shelf-action-btn--active': sortDrawerOpen }"
            :aria-expanded="sortDrawerOpen"
            @click="sortDrawerOpen = !sortDrawerOpen"
          >
            <v-icon icon="mdi-sort" size="17" aria-hidden="true" />
            <span>{{ sortLabel }}</span>
            <v-icon
              icon="mdi-chevron-down"
              size="16"
              aria-hidden="true"
              class="shelf-sort-chevron"
              :class="{ 'shelf-sort-chevron--open': sortDrawerOpen }"
            />
          </button>
          <v-select
            v-else
            :model-value="shelfSort"
            :items="sortOptions"
            item-title="title"
            item-value="value"
            aria-label="书架排序"
            variant="outlined"
            density="compact"
            hide-details
            class="shelf-sort-select"
            :list-props="sortMenuListProps"
            @update:model-value="handleSelectSort"
          />
        </template>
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

    <div class="shelf-body">
      <Transition name="shelf-sort-drop">
        <div
          v-if="compact && !isHistory && user && sortDrawerOpen"
          class="shelf-sort-overlay"
          role="region"
          aria-label="书架排序选项"
        >
          <button
            type="button"
            class="shelf-sort-backdrop"
            aria-label="关闭排序选项"
            @click="sortDrawerOpen = false"
          />
          <div class="shelf-sort-drawer">
            <button
              v-for="opt in sortOptions"
              :key="opt.value"
              type="button"
              class="shelf-sort-drawer-item"
              :class="{ 'shelf-sort-drawer-item--active': shelfSort === opt.value }"
              @click="handleSelectSort(opt.value)"
            >
              <span>{{ opt.title }}</span>
              <v-icon v-if="shelfSort === opt.value" icon="mdi-check" size="18" />
            </button>
          </div>
        </div>
      </Transition>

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

          <nav v-if="currentPageCount > 1" class="shelf-pagination" aria-label="分页导航">
            <v-pagination
              :model-value="currentPage"
              :length="currentPageCount"
              :total-visible="compact ? 5 : 7"
              density="comfortable"
              rounded="circle"
              active-color="#ae604e"
              color="#7a5c47"
              @update:model-value="handlePageChange"
            />
          </nav>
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
    </div>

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
      v-model:confirm-open="confirmDialogOpen"
      :confirm-title
      :confirm-message
      :confirm-action-text
      :busy="mutating"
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
  position: relative;
  z-index: 28;
  background: #f9f5ee;
  padding-bottom: 16px;
  gap: 12px;
  flex-wrap: wrap;
}

.shelf-body {
  position: relative;
  min-height: calc(100svh - 240px);
}

.shelf-sort-chevron {
  transition: transform 180ms ease;
}

.shelf-sort-chevron--open {
  transform: rotate(180deg);
}

.shelf-sort-overlay {
  position: absolute;
  inset: 0;
  z-index: 25;
  overflow: hidden;
}

.shelf-sort-backdrop {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  padding: 0;
  background: rgb(56 36 25 / 32%);
  cursor: pointer;
}

.shelf-sort-drawer {
  position: relative;
  z-index: 1;
  background: #fffdf8;
  border-top: 1px solid #ece3d5;
  border-radius: 0 0 18px 18px;
  box-shadow: 0 12px 28px rgb(80 58 48 / 14%);
  padding: 4px 18px 10px;
  display: flex;
  flex-direction: column;
}

.shelf-sort-drawer-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 4px;
  border: 0;
  background: transparent;
  color: #503a30;
  font-size: 15px;
  cursor: pointer;
}

.shelf-sort-drawer-item + .shelf-sort-drawer-item {
  border-top: 1px solid #f0e6d8;
}

.shelf-sort-drawer-item--active {
  color: #ab6254;
  font-weight: 600;
}

.shelf-sort-drop-enter-active,
.shelf-sort-drop-leave-active {
  transition: opacity 180ms ease;
}

.shelf-sort-drop-enter-active .shelf-sort-drawer,
.shelf-sort-drop-leave-active .shelf-sort-drawer {
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

.shelf-sort-drop-enter-from,
.shelf-sort-drop-leave-to {
  opacity: 0;
}

.shelf-sort-drop-enter-from .shelf-sort-drawer,
.shelf-sort-drop-leave-to .shelf-sort-drawer {
  transform: translateY(-100%);
}

@media (prefers-reduced-motion: reduce) {
  .shelf-sort-chevron,
  .shelf-sort-drop-enter-active,
  .shelf-sort-drop-leave-active,
  .shelf-sort-drop-enter-active .shelf-sort-drawer,
  .shelf-sort-drop-leave-active .shelf-sort-drawer {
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

.shelf-actions {
  display: flex;
  align-items: center;
  gap: 16px;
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

.shelf-pagination {
  display: flex;
  justify-content: center;
  padding: 20px 16px 32px;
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

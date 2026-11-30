<script setup lang="ts">
const route = useRoute();
const router = useRouter();
const store = useWebWorkStore();
const { isMobile } = useDevice();
const compact = ref(isMobile);
const searchFocused = ref(false);
const headerVisible = useScrollReveal(true, {
  showAtTop: () => barHeight.value,
  alwaysVisible: searchFocused,
  clampToDocument: true,
  animationFrame: true,
});
const toggleDrawer = inject<() => void>('toggle-drawer-fn', () => {});
const currentInputKey = ref(String(route.query.key ?? ''));
const links = [
  { to: '/manga', label: '漫画' },
  { to: '/novel', label: '小说' },
  { to: '/classify', label: '分类' },
  { to: '/contact', label: '反馈' },
];
const isActive = (path: string) => route.path === path || route.path.startsWith(`${path}/`);
const barHeight = computed(() => (compact.value ? 56 : 64));
const currentLoading = computed(() =>
  route.path.startsWith('/novel') ? store.novelIsLoading : store.mangaIsLoading,
);

// SSR 先按设备判断；挂载后响应窗口宽度，首轮水合结构保持一致。
onMounted(() => {
  const media = window.matchMedia('(max-width: 760px)');
  const update = () => {
    compact.value = media.matches;
  };
  update();
  media.addEventListener('change', update);
  onBeforeUnmount(() => media.removeEventListener('change', update));
});

const isListPage = computed(
  () =>
    route.path === '/search' ||
    route.path === '/manga' ||
    route.path === '/novel' ||
    route.path.startsWith('/classify/'),
);
let lastSyncedRouteKey: string | undefined;
const navigateToSearch = (keyword?: string, replace = false) => {
  const path = replace ? route.path : '/search';
  const normalized = keyword ?? '';
  const query =
    path === '/search'
      ? {
          ...(route.path === '/search' && route.query.tab ? { tab: route.query.tab } : {}),
          key: keyword,
        }
      : { ...route.query, key: keyword };
  if (path === route.path && String(route.query.key ?? '') === normalized) {
    return Promise.resolve();
  }
  if (replace && path === route.path) {
    lastSyncedRouteKey = normalized;
  } else {
    lastSyncedRouteKey = undefined;
  }
  const target = { path, query };
  return replace ? router.replace(target) : router.push(target);
};
const liveSearch = useLiveSearch((keyword) => {
  if (!isListPage.value) return undefined;
  return navigateToSearch(keyword, true);
});
const handleInputUpdate = (value: string | null | undefined) => {
  if (!isListPage.value) return;
  liveSearch.update(value);
};
const handleCompositionEnd = () => {
  if (!isListPage.value) return;
  liveSearch.finishComposition(currentInputKey.value);
};
watch([() => route.path, () => route.query.key], ([nextPath, nextKey], [prevPath]) => {
  const routeKey = String(nextKey ?? '');
  if (
    nextPath === prevPath &&
    lastSyncedRouteKey !== undefined &&
    routeKey === lastSyncedRouteKey
  ) {
    lastSyncedRouteKey = undefined;
    return;
  }
  lastSyncedRouteKey = undefined;
  liveSearch.cancel();
  currentInputKey.value = routeKey;
});
const handleSearchSubmit = () => {
  liveSearch.cancel();
  const keyword = currentInputKey.value.trim();
  if (keyword) trackSearchSubmit(keyword);
  searchFocused.value = false;
  return navigateToSearch(keyword || undefined);
};
const handleClearSearch = () => {
  liveSearch.cancel();
  currentInputKey.value = '';
  if (isListPage.value) {
    void navigateToSearch(undefined, true);
  }
};
const openMobileSearchPage = () => {
  liveSearch.cancel();
  const keyword = currentInputKey.value.trim();
  void router.push({
    path: '/search',
    query: keyword ? { key: keyword } : {},
  });
};
const handleSearchSelect = () => {
  liveSearch.cancel();
  searchFocused.value = false;
};
</script>

<template>
  <v-app-bar
    class="journal-bar"
    color="#fffaf1"
    :height="barHeight"
    :class="{ 'journal-bar--hidden': !headerVisible && !searchFocused }"
    :inert="!headerVisible && !searchFocused"
    :elevation="0"
  >
    <div class="journal-header" :class="{ 'journal-header--compact': compact }">
      <div class="journal-top">
        <v-btn
          v-if="compact"
          class="journal-icon"
          icon="mdi-menu"
          variant="text"
          aria-label="打开菜单"
          @click="toggleDrawer"
        />
        <NavBrand :compact />
        <nav v-if="!compact" class="journal-tabs" aria-label="主导航">
          <NuxtLink
            v-for="link in links"
            :key="link.to"
            :to="link.to"
            class="journal-tab"
            :class="{ 'journal-tab--active': isActive(link.to) }"
            :aria-current="isActive(link.to) ? 'page' : undefined"
            >{{ link.label }}</NuxtLink
          >
        </nav>
        <form
          v-if="!compact"
          class="journal-search"
          role="search"
          aria-label="站内搜索"
          @submit.prevent="handleSearchSubmit"
        >
          <WorkSearchField
            v-model="currentInputKey"
            class="journal-search-field"
            :loading="currentLoading"
            @update:model-value="handleInputUpdate"
            @compositionstart="liveSearch.startComposition"
            @compositionend="handleCompositionEnd"
            @focusin="searchFocused = true"
            @focusout="searchFocused = false"
            @search="handleSearchSubmit"
            @clear="handleClearSearch"
            @select="handleSearchSelect"
          />
        </form>
        <button
          v-else-if="route.path !== '/search'"
          type="button"
          class="journal-mobile-search-entry"
          aria-label="前往搜索页"
          @click="openMobileSearchPage"
        >
          <span class="journal-mobile-search-placeholder">
            {{ currentInputKey.trim() || '搜索漫画、小说' }}
          </span>
          <v-icon icon="mdi-magnify" size="18" aria-hidden="true" />
        </button>
      </div>
    </div>
  </v-app-bar>
</template>

<style scoped>
.journal-bar {
  border-bottom: 1px solid #e7d8c7;
  box-shadow: 0 3px 12px rgb(106 77 51 / 5%) !important;
  color: #6f5949 !important;
}
/* 保留 Vuetify 的布局占位，只移动页眉，避免滚动方向被布局回弹干扰。 */
.journal-bar--hidden {
  transform: translateY(-100%) !important;
  pointer-events: none;
}
.journal-header {
  width: 100%;
  max-width: 1200px;
  margin-inline: auto;
  padding-inline: 24px;
  min-width: 0;
}
.journal-top {
  display: flex;
  align-items: center;
  gap: 28px;
  height: 64px;
  min-width: 0;
}
.journal-tabs {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.journal-tab {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 64px;
  height: 36px;
  padding: 0 16px;
  border-radius: 7px 7px 3px 3px;
  color: #88705e;
  font-size: 14px;
  text-decoration: none;
  transition:
    background-color 150ms,
    color 150ms;
}
.journal-tab:hover {
  background: #f5ece1;
  color: #654a3a;
}
.journal-tab--active {
  background: #f5e7e2;
  color: #996866;
}
.journal-tab--active::after {
  content: '';
  position: absolute;
  bottom: 3px;
  left: calc(50% - 10px);
  width: 20px;
  height: 2px;
  border-radius: 2px;
  background: #c68d85;
}
.journal-tab:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 3px;
}
.journal-search {
  flex: 0 1 360px;
  margin-left: auto;
  min-width: 0;
}
.journal-icon {
  flex: 0 0 40px;
  width: 40px;
  height: 40px;
  color: #92755f;
}
.journal-header--compact {
  padding-inline: 10px;
}
.journal-header--compact .journal-top {
  height: 56px;
  gap: 6px;
}
.journal-header--compact .journal-icon {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
}
.journal-mobile-search-entry {
  flex: 1 1 0;
  max-width: 176px;
  min-width: 0;
  height: 36px;
  margin-left: auto;
  padding: 0 10px 0 12px;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  background: #f7f0e5;
  border: 1px solid rgb(139 117 97 / 22%);
  border-radius: 9px;
  color: #8b7561;
  font-size: 12px;
  cursor: pointer;
}
.journal-mobile-search-entry:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}
.journal-mobile-search-placeholder {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 360px) {
  .journal-header--compact :deep(.brand-moelian) {
    width: 74px;
    height: 28px;
  }
}
@media (min-width: 761px) and (max-width: 1000px) {
  .journal-header {
    padding-inline: 16px;
  }
  .journal-top {
    gap: 16px;
  }
  .journal-tabs {
    gap: 2px;
  }
  .journal-tab {
    min-width: 54px;
    padding-inline: 12px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .journal-tab {
    transition: none;
  }
}
</style>

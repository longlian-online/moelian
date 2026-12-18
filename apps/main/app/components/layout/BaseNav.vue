<script setup lang="ts">
const route = useRoute();
const router = useRouter();
const store = useWebWorkStore();
const authStore = useUserAuthStore();
const { isMobile: compact } = useDevice();
const searchFocused = ref(false);
const accountMenuOpen = ref(false);
const keepHeaderVisible = computed(() => searchFocused.value || accountMenuOpen.value);
const headerVisible = useScrollReveal(true, {
  showAtTop: () => barHeight.value,
  alwaysVisible: keepHeaderVisible,
  clampToDocument: true,
  animationFrame: true,
});
const toggleDrawer = inject<() => void>('toggle-drawer-fn', () => {});
const mobileSearchInput =
  useTemplateRef<Pick<HTMLInputElement, 'focus' | 'blur'>>('mobileSearchInput');
const currentInputKey = ref(String(route.query.key ?? ''));
const isMobileSearchPage = computed(() => compact.value && route.path === '/search');
const links = computed(() => [
  { to: '/manga', label: '漫画' },
  { to: '/novel', label: '小说' },
  { to: '/classify', label: '分类' },
  ...(authStore.isLoggedIn ? [{ to: '/shelf', label: '书架' }] : []),
  { to: '/contact', label: '反馈' },
]);
const isActive = (path: string) => route.path === path || route.path.startsWith(`${path}/`);
const barHeight = computed(() => (compact.value ? 56 : 64));
const currentLoading = computed(() =>
  route.path.startsWith('/novel') ? store.novelIsLoading : store.mangaIsLoading,
);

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
  liveSearch.finishComposition(currentInputKey.value, isListPage.value);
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
  mobileSearchInput.value?.blur();
  searchFocused.value = false;
  return navigateToSearch(keyword.length > 0 ? keyword : undefined, route.path === '/search');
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
const handleMobileSearchBack = () => {
  liveSearch.cancel();
  if (typeof router.options.history.state.back === 'string') {
    router.back();
    return;
  }
  void router.replace('/manga');
};
watch(
  isMobileSearchPage,
  async (active) => {
    if (!active || String(route.query.key ?? '').trim()) return;
    await nextTick();
    mobileSearchInput.value?.focus();
  },
  { immediate: true },
);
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
    :class="{ 'journal-bar--hidden': !headerVisible && !keepHeaderVisible }"
    :inert="!headerVisible && !keepHeaderVisible"
    :elevation="0"
  >
    <div class="journal-header" :class="{ 'journal-header--compact': compact }">
      <div v-if="isMobileSearchPage" class="journal-top journal-mobile-search-bar">
        <v-btn
          class="journal-icon journal-mobile-back"
          icon="mdi-chevron-left"
          variant="text"
          aria-label="返回"
          @click="handleMobileSearchBack"
        />
        <form
          class="journal-mobile-search-form"
          role="search"
          aria-label="站内搜索"
          @submit.prevent="handleSearchSubmit"
        >
          <v-text-field
            ref="mobileSearchInput"
            v-model="currentInputKey"
            class="journal-mobile-pill-field"
            prepend-inner-icon="mdi-magnify"
            placeholder="搜索书名、作者、汉化组"
            variant="outlined"
            density="compact"
            rounded="pill"
            hide-details
            single-line
            clearable
            maxlength="100"
            autocomplete="off"
            @update:model-value="handleInputUpdate"
            @compositionstart="liveSearch.startComposition"
            @compositionend="handleCompositionEnd"
            @focusin="searchFocused = true"
            @focusout="searchFocused = false"
            @click:clear="handleClearSearch"
          />
          <button type="submit" class="journal-mobile-search-submit">搜索</button>
        </form>
      </div>
      <div v-else class="journal-top">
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
        <button
          v-if="compact"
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
        <form
          v-else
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
        <UserAccountMenu v-model:menu-open="accountMenuOpen" :compact />
      </div>
    </div>
  </v-app-bar>
</template>

<style scoped>
.journal-bar {
  border-bottom: 1px solid #e7d8c7;
  box-shadow: 0 3px 12px rgb(106 77 51 / 5%) !important;
  color: #6f5949 !important;
  overflow: visible !important;
}
.journal-bar :deep(.v-toolbar__content) {
  overflow: visible;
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
  padding-inline: 10px 12px;
}
.journal-header--compact .journal-top {
  height: 56px;
  gap: 10px;
}
.journal-header--compact .journal-icon {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
}
.journal-mobile-search-entry {
  flex: 1 1 0;
  min-width: 0;
  height: 36px;
  padding: 0 12px 0 14px;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  background: #f7f0e5;
  border: 1px solid rgb(139 117 97 / 22%);
  border-radius: 999px;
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
.journal-mobile-search-bar {
  gap: 6px;
}
.journal-mobile-back {
  margin-left: -6px;
}
.journal-mobile-search-form {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}
.journal-mobile-pill-field {
  flex: 1 1 0;
  min-width: 0;
}
.journal-mobile-pill-field :deep(.v-field) {
  background: #f7f0e5;
  color: #5a463d;
  font-size: 13px;
  --v-field-padding-start: 10px;
  --v-field-padding-end: 6px;
}
.journal-mobile-pill-field :deep(.v-field__outline) {
  --v-field-border-opacity: 0.22;
  color: #b49a83;
}
.journal-mobile-pill-field :deep(.v-field__prepend-inner) {
  padding-inline-end: 4px;
  color: #967a65;
}
.journal-mobile-pill-field :deep(.v-field__input) {
  min-width: 0;
}
.journal-mobile-search-submit {
  flex: 0 0 auto;
  padding: 6px 4px;
  border: 0;
  background: transparent;
  color: #c86452;
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.journal-mobile-search-submit:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
  border-radius: 4px;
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

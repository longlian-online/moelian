<script setup lang="ts">
const route = useRoute();
const nuxtError = useError();
const { trackSearchSubmit } = useAnalytics();
const activeQuery = useHydratedRouteQuery();
const router = useRouter();
const workListLoading = useState<boolean>('work-list-loading', () => false);
const authStore = useUserAuthStore();
const { user, loading: authLoading, hydrated: authHydrated } = storeToRefs(authStore);
const { openDialog: openAccountDialog } = useUserAccountDialogStore();
const { isMobile: compact } = useDevice();
const searchFocused = ref(false);
const accountMenuOpen = ref(false);
const keepHeaderVisible = computed(() => searchFocused.value || accountMenuOpen.value);
const DESKTOP_BAR_HEIGHT = 64;
const MOBILE_BAR_HEIGHT = 56;

const headerVisible = useScrollReveal(true, {
  showAtTop: () => (compact.value ? MOBILE_BAR_HEIGHT : DESKTOP_BAR_HEIGHT),
  alwaysVisible: keepHeaderVisible,
  clampToDocument: true,
  animationFrame: true,
});
const sharedHeaderVisible = useState<boolean>('site-header-visible', () => true);
if (import.meta.client) {
  watchEffect(() => {
    sharedHeaderVisible.value = headerVisible.value || keepHeaderVisible.value;
  });
}
const { toggleDrawer } = useAppDrawer();
const mobileSearchInput =
  useTemplateRef<Pick<HTMLInputElement, 'focus' | 'blur'>>('mobileSearchInput');
const currentInputKey = ref(String(activeQuery.value.key ?? ''));
const isSearchPage = computed(() => route.path === '/search');
const isClassifyPage = computed(() => isSiteSectionActive(route.path, classifySection.to));
const isMobileSearchPage = computed(() => compact.value && isSearchPage.value);
const currentLoading = computed(
  () => (route.path === '/manga' || route.path === '/novel') && workListLoading.value,
);

const isListPage = computed(
  () =>
    !nuxtError.value &&
    (route.path === '/search' ||
      route.path === '/manga' ||
      route.path === '/novel' ||
      route.path.startsWith('/classify/')),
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
      : { ...route.query, key: keyword, page: undefined };
  if (path === route.path && String(route.query.key ?? '') === normalized) {
    return Promise.resolve();
  }
  if (replace && path === route.path) {
    lastSyncedRouteKey = normalized;
  } else {
    lastSyncedRouteKey = undefined;
  }
  const target = { path, query };
  return navigateTo(target, { replace });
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
watch([() => route.path, () => activeQuery.value.key], ([nextPath, nextKey], [prevPath]) => {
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
  void navigateTo({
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
  void navigateTo('/', { replace: true });
};
const focusMobileSearchInput = async () => {
  if (!isMobileSearchPage.value || String(route.query.key ?? '').trim()) return;
  await nextTick();
  mobileSearchInput.value?.focus();
};
watch(isMobileSearchPage, () => {
  void focusMobileSearchInput();
});
onMounted(() => {
  void focusMobileSearchInput();
});
const handleSearchSelect = () => {
  liveSearch.cancel();
  searchFocused.value = false;
};
</script>

<template>
  <VAppBar
    class="journal-bar"
    color="#fffaf1"
    :height="DESKTOP_BAR_HEIGHT"
    :class="{ 'journal-bar--hidden': !headerVisible && !keepHeaderVisible }"
    :inert="!headerVisible && !keepHeaderVisible"
    :elevation="0"
  >
    <div class="journal-header">
      <div v-if="isSearchPage" class="journal-top journal-mobile-search-bar journal-mobile-only">
        <VBtn
          class="journal-icon journal-mobile-back"
          icon="mdi:chevron-left"
          variant="text"
          aria-label="返回"
          @click="handleMobileSearchBack"
        />
        <form
          class="journal-mobile-search-form"
          role="search"
          aria-label="移动端站内搜索"
          @submit.prevent="handleSearchSubmit"
        >
          <VTextField
            ref="mobileSearchInput"
            v-model="currentInputKey"
            class="journal-mobile-pill-field"
            prepend-inner-icon="mdi:magnify"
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
      <div class="journal-top" :class="{ 'journal-desktop-only': isSearchPage }">
        <button
          v-if="user"
          type="button"
          class="journal-mobile-account journal-mobile-only"
          :aria-label="`打开抽屉菜单：${user.nickname}`"
          @click="toggleDrawer"
        >
          <span class="journal-mobile-avatar" aria-hidden="true">
            <UserAvatar :src="user.avatarUrl" :size="32" />
          </span>
        </button>
        <span
          v-else-if="authLoading || !authHydrated"
          class="journal-mobile-avatar-skeleton moelian-skeleton journal-mobile-only"
          aria-hidden="true"
        />
        <VBtn
          v-else
          variant="flat"
          aria-label="登录"
          title="登录"
          class="journal-mobile-login journal-mobile-only"
          @click="openAccountDialog('login')"
        >
          登录
        </VBtn>
        <NavBrand />
        <SiteSectionNav class="journal-desktop-only" />
        <button
          type="button"
          class="journal-mobile-search-entry journal-mobile-only"
          :aria-label="currentInputKey.trim() ? `搜索：${currentInputKey.trim()}` : undefined"
          @click="openMobileSearchPage"
        >
          <span class="journal-mobile-search-placeholder">
            {{ currentInputKey.trim() || '搜索漫画、小说' }}
          </span>
          <VIcon icon="mdi:magnify" size="18" aria-hidden="true" />
        </button>
        <NuxtLink
          :to="classifySection.to"
          class="journal-mobile-classify journal-mobile-only"
          :aria-current="isClassifyPage ? 'page' : undefined"
          :aria-label="classifySection.label"
        >
          <SiteSectionIcon
            :paths="classifySection.iconPaths"
            :active="isClassifyPage"
            class="journal-mobile-classify__icon"
          />
          <span class="journal-mobile-classify__label">{{ classifySection.label }}</span>
        </NuxtLink>
        <form
          class="journal-search journal-desktop-only"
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
        <UserAccountMenu v-model:menu-open="accountMenuOpen" class="journal-desktop-only" />
      </div>
    </div>
  </VAppBar>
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
@media (min-width: 761px) {
  .journal-mobile-only {
    display: none !important;
  }
}
@media (max-width: 760px) {
  .journal-desktop-only {
    display: none !important;
  }
  .journal-bar :deep(.v-toolbar__content) {
    height: 56px !important;
  }
  .journal-header {
    padding-inline: 10px;
  }
  .journal-top {
    height: 56px;
    gap: 8px;
  }
  .journal-icon {
    flex: 0 0 36px;
    width: 36px;
    height: 36px;
  }
  .journal-header :deep(.brand-moelian) {
    width: 82px;
    height: 32px;
  }
}
.journal-mobile-avatar-skeleton {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  border-radius: 999px;
}
.journal-mobile-login {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  min-width: 36px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid #e7d8c7;
  background: #f9f2e7;
  color: #996866;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0;
  text-transform: none;
}
.journal-mobile-login:hover:not(:disabled) {
  background: #f3e6d6;
  border-color: #d9c2aa;
}
.journal-mobile-account {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  border: 1px solid #e7d8c7;
  background: #f9f2e7;
  cursor: pointer;
}
.journal-mobile-account:focus-visible {
  outline: 2px solid #df9462;
  outline-offset: 2px;
}
.journal-mobile-avatar {
  width: 32px;
  height: 32px;
  border-radius: 999px;
  background: linear-gradient(135deg, #f4ddc8, #e9c1a1);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.journal-mobile-search-entry {
  flex: 1 1 0;
  min-width: 0;
  height: 36px;
  padding: 0 10px 0 12px;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  background: #f7f0e5;
  border: 1px solid rgb(139 117 97 / 22%);
  border-radius: 999px;
  color: #705b4a;
  font-size: 12px;
  cursor: pointer;
}
.journal-mobile-classify {
  flex: 0 0 32px;
  width: 32px;
  height: 40px;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border-radius: 8px;
  color: #765b46;
  text-decoration: none;
  transition:
    color 150ms ease,
    transform 140ms cubic-bezier(0.23, 1, 0.32, 1);
}
.journal-mobile-classify:active {
  transform: scale(0.95);
}
.journal-mobile-classify:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 2px;
}
.journal-mobile-classify[aria-current='page'] {
  color: var(--site-navigation-orange);
  font-weight: 700;
}
.journal-mobile-classify__icon {
  width: 19px;
  height: 19px;
  flex-shrink: 0;
}
.journal-mobile-classify__label {
  font-size: 10px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}
.journal-mobile-classify[aria-current='page'] .journal-mobile-classify__label {
  font-weight: 700;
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
  .journal-header :deep(.brand-moelian) {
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
}
</style>

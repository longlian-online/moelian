<script setup lang="ts">
defineSlots<{ default(): unknown }>();
defineOptions({ name: 'DefaultLayout' });

const { isMobile } = useDevice();
const {
  visible: descriptionSheetVisible,
  title: descriptionSheetTitle,
  description: descriptionSheetDescription,
  returnFocusTo: descriptionSheetReturnFocusTo,
} = provideWorkDescriptionSheet();
const { refresh: refreshUser, nextCheck } = useUserAuth();
const syncUser = () => {
  if (document.visibilityState === 'visible') void refreshUser();
};
let stopSessionListener: (() => void) | undefined;
watch(
  nextCheck,
  (at, _, onCleanup) => {
    if (!import.meta.client || at === null) return;
    const timer = setTimeout(syncUser, Math.max(0, at - Date.now()));
    onCleanup(() => clearTimeout(timer));
  },
  { immediate: true },
);
onMounted(() => {
  clearLegacyUserToken();
  stopSessionListener = listenForSessionChanges(() => {
    void refreshUser(true);
  });
  syncUser();
  window.addEventListener('focus', syncUser);
  document.addEventListener('visibilitychange', syncUser);
});
onBeforeUnmount(() => {
  window.removeEventListener('focus', syncUser);
  stopSessionListener?.();
  document.removeEventListener('visibilitychange', syncUser);
});
const drawer = ref(false);
const toggleDrawer = () => {
  drawer.value = !drawer.value;
};
const isNavbarVisible = ref(true);
provide('isNavbarVisible', isNavbarVisible);
provide('drawer-state', drawer);
provide('toggle-drawer-fn', toggleDrawer);

const theme = useVTheme();
const route = useRoute();

const { applyReaderTheme, themeChoice } = useReaderTheme();

watch(
  () => route.meta.readerTheme,
  (mode) => {
    if (mode === 'novel' || mode === 'setting') {
      applyReaderTheme(themeChoice.value);
    } else if (mode === 'manga') {
      theme.change('dark');
    } else {
      theme.change('light');
    }
  },
  { immediate: true },
);
</script>

<template>
  <v-app
    id="app"
    :class="{
      'site-page-layout': route.meta.readerTheme !== 'manga' && route.meta.readerTheme !== 'novel',
      'bookshelf-layout': ['manga', 'novel'].includes(String(route.name)),
      'classify-layout': route.path.startsWith('/classify'),
      'contact-layout': route.name === 'contact',
      'search-layout': route.name === 'search',
      'mobile-novel-reader-layout': isMobile && route.meta.readerTheme === 'novel',
      'manga-reader-layout': route.meta.readerTheme === 'manga',
    }"
  >
    <AppDrawer />
    <Transition name="fade">
      <BaseNav v-if="!$route.meta.baseNav && isNavbarVisible" />
    </Transition>
    <v-main>
      <slot />
    </v-main>
    <BackToTop v-if="!route.meta.baseNav && !route.meta.readerTheme" />
    <Tip />
    <WorkDescriptionSheet
      v-model="descriptionSheetVisible"
      :title="descriptionSheetTitle"
      :description="descriptionSheetDescription"
      :return-focus-to="descriptionSheetReturnFocusTo"
    />
    <UserAccountDialog />
    <DesktopFooter v-if="!$route.meta.hideFooter" />
  </v-app>
</template>

<style>
.site-page-layout {
  --site-page-max-width: 1600px;
  background: #f4eee4;
}
.site-page-layout > .v-application__wrap {
  width: 100%;
  max-width: var(--site-page-max-width);
  margin-inline: auto;
  background: rgb(var(--v-theme-background));
}
/* 固定导航脱离页面容器，宽度仍需与页面外框一致。 */
.site-page-layout .journal-bar {
  inset-inline: 0;
  max-width: var(--site-page-max-width);
  margin-inline: auto;
}

.mobile-novel-reader-layout .v-main,
.manga-reader-layout .v-main {
  padding: 0 !important;
}
.manga-reader-layout .v-application__wrap {
  background: #121212;
}

.classify-layout .v-main,
.contact-layout .v-main {
  padding-bottom: 0;
  background: #fdfaf8;
}
.search-layout .v-main {
  padding-bottom: 0;
  background: #f9f5ee;
}
.classify-layout .v-application__wrap {
  background: #eef0e9;
}

.bookshelf-layout .v-application__wrap,
.bookshelf-layout .v-main,
.bookshelf-layout .v-main > .v-sheet {
  background: #eee3d3;
}
.bookshelf-layout .v-main {
  padding-bottom: 0;
}
.bookshelf-layout .v-pagination {
  padding: 12px 0;
  color: #707766;
}
.bookshelf-layout .v-pagination .v-pagination__item--is-active {
  background: #dce2d2;
  border-radius: 8px;
}

.v-main {
  padding-bottom: 56px;
}
.fade-enter-active,
.fade-leave-active {
  transition: all 0.3s ease;
}

.fade-enter-from {
  opacity: 0;
  transform: translateY(-20px);
}

.fade-leave-to {
  opacity: 0;
  transform: translateY(20px);
}
</style>

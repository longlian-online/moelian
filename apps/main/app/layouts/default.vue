<script setup lang="ts">
defineSlots<{ default(): unknown }>();
defineOptions({ name: 'DefaultLayout' });

const { isMobile } = useDevice();
const accountDialogStore = useUserAccountDialogStore();
const {
  visible: descriptionSheetVisible,
  title: descriptionSheetTitle,
  description: descriptionSheetDescription,
  returnFocusTo: descriptionSheetReturnFocusTo,
} = provideWorkDescriptionSheet();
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
const showSiteNav = computed(() => !route.meta.baseNav && isNavbarVisible.value);
const showBottomNav = computed(() => isMobile.value && showSiteNav.value);
const isReaderRoute = computed(
  () => route.meta.readerTheme === 'manga' || route.meta.readerTheme === 'novel',
);
const { hasSeasonalTheme, themeKey, themeConfig } = useSiteTheme();
const siteThemeName = computed(() => (isReaderRoute.value ? 'default' : themeKey.value));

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
    :data-site-theme="siteThemeName"
    :class="{
      'site-page-layout': !isReaderRoute,
      'with-bottom-nav': showBottomNav,
      'bookshelf-layout': ['manga', 'novel'].includes(String(route.name)),
      'classify-layout': route.path.startsWith('/classify'),
      'contact-layout': route.name === 'contact',
      'search-layout': route.name === 'search',
      'shelf-layout': route.name === 'shelf',
      'mobile-novel-reader-layout': isMobile && route.meta.readerTheme === 'novel',
      'manga-reader-layout': route.meta.readerTheme === 'manga',
    }"
  >
    <SiteThemeAmbient v-if="!isReaderRoute && themeConfig.ambientEffect === 'snow'" />
    <SiteThemePullSwitch v-if="!isReaderRoute && hasSeasonalTheme" />
    <AppDrawer />
    <Transition name="fade">
      <BaseNav v-if="showSiteNav" />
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
    <LazyUserAccountDialog v-if="accountDialogStore.hasOpened" />
    <DesktopFooter v-if="!$route.meta.hideFooter" />
    <SiteSectionNav v-if="showBottomNav" bottom />
  </v-app>
</template>

<style>
.site-page-layout {
  --site-page-max-width: 1600px;
  --site-navigation-orange: #b84f1a;
  --site-navigation-muted: #6b6b6b;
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
.with-bottom-nav {
  --site-bottom-nav-offset: calc(48px + env(safe-area-inset-bottom, 0px));
}
.with-bottom-nav > .v-application__wrap {
  padding-bottom: var(--site-bottom-nav-offset);
}
.with-bottom-nav > .v-application__wrap > .v-main {
  /* Vuetify 在 SSR 首屏尚未计入固定顶栏，先预留手机顶栏的高度和底边线。 */
  padding-top: calc(max(56px, var(--v-layout-top, 0px)) + 1px);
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
.search-layout .v-main,
.shelf-layout .v-main {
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

.site-page-layout[data-site-theme='christmas'] .bookshelf::after,
.site-page-layout[data-site-theme='christmas'] .shelf-board::after {
  content: '';
  position: absolute;
  top: 16px;
  left: 0;
  right: 0;
  height: 28px;
  z-index: 6;
  pointer-events: none;
  background-repeat: repeat-x;
  background-size: 320px 28px;
  background-image: url('/themes/christmas/fairy-lights.svg');
  animation: site-theme-lights-twinkle 3.8s ease-in-out infinite;
}
.site-page-layout[data-site-theme='christmas'] .shelf-board:nth-of-type(even)::after {
  background-position-x: -110px;
  animation-delay: -1.9s;
}
.site-page-layout[data-site-theme='christmas'] .shelf-page--mobile .bookshelf::after {
  display: none;
}
.site-page-layout[data-site-theme='christmas'] .shelf-page--mobile .shelf-board::after {
  top: 48px;
}
.site-page-layout[data-site-theme='christmas'] .shelf-board::before {
  content: '';
  position: absolute;
  top: -5px;
  left: 0;
  right: 0;
  height: 15px;
  z-index: 5;
  pointer-events: none;
  background-repeat: repeat-x;
  background-size: 360px 15px;
  background-image: url('/themes/christmas/shelf-snow.svg');
  filter: drop-shadow(0 2px 2px rgb(96 70 50 / 18%));
}
.site-page-layout[data-site-theme='christmas'] .shelf-board:nth-of-type(even)::before {
  background-position-x: -145px;
}
.site-page-layout[data-site-theme='christmas'] .shelf-bracket::before,
.site-page-layout[data-site-theme='christmas'] .shelf-bracket::after {
  content: '';
  position: absolute;
  top: -7px;
  width: 30px;
  height: 25px;
  pointer-events: none;
  background: url('/themes/christmas/holly.svg') no-repeat center / contain;
  filter: drop-shadow(0 1px 2px rgb(89 59 39 / 22%));
}
.site-page-layout[data-site-theme='christmas'] .shelf-bracket::before {
  left: -10px;
}
.site-page-layout[data-site-theme='christmas'] .shelf-bracket::after {
  right: -10px;
  transform: scaleX(-1);
}
.site-page-layout[data-site-theme='christmas'] .back-to-top {
  border-color: #dfbeb7;
  background: #fff9f5;
  color: #b44b45;
}
.site-page-layout[data-site-theme='christmas'] .back-to-top .v-icon {
  transition: transform 0.6s ease;
}
.site-page-layout[data-site-theme='christmas'] .back-to-top:hover .v-icon {
  transform: rotate(90deg);
}
@keyframes site-theme-lights-twinkle {
  0%,
  100% {
    opacity: 0.88;
  }
  50% {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .site-page-layout[data-site-theme='christmas'] .bookshelf::after,
  .site-page-layout[data-site-theme='christmas'] .shelf-board::after {
    animation: none;
  }
  .site-page-layout[data-site-theme='christmas'] .back-to-top .v-icon {
    transition: none;
  }
  .site-page-layout[data-site-theme='christmas'] .back-to-top:hover .v-icon {
    transform: none;
  }
}
</style>

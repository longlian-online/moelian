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
const {
  visible: tooltipVisible,
  target: tooltipTarget,
  text: tooltipText,
  location: tooltipLocation,
} = provideGlobalTooltip();
const drawer = ref(false);
const toggleDrawer = () => {
  drawer.value = !drawer.value;
};
const isNavbarVisible = ref(true);
provide('isNavbarVisible', isNavbarVisible);
provide('drawer-state', drawer);
provide('toggle-drawer-fn', toggleDrawer);

const theme = useTheme();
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
      void theme.change('dark');
    } else {
      void theme.change('light');
    }
  },
  { immediate: true },
);
</script>

<template>
  <VApp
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
    <VMain>
      <slot />
    </VMain>
    <BackToTop v-if="!route.meta.baseNav && !route.meta.readerTheme" />
    <Tip />
    <GlobalTooltip
      v-if="tooltipTarget && tooltipText"
      v-model="tooltipVisible"
      :target="tooltipTarget"
      :text="tooltipText"
      :location="tooltipLocation"
    />
    <WorkDescriptionSheet
      v-model="descriptionSheetVisible"
      :title="descriptionSheetTitle"
      :description="descriptionSheetDescription"
      :return-focus-to="descriptionSheetReturnFocusTo"
    />
    <LazyUserAccountDialog v-if="accountDialogStore.hasOpened" />
    <DesktopFooter v-if="!$route.meta.hideFooter" />
    <SiteSectionNav v-if="showBottomNav" bottom />
  </VApp>
</template>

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
provideAppDrawer();

const theme = useTheme();
const route = useRoute();
const { hasSeasonalTheme, themeKey, themeConfig } = useSiteTheme();
const { applyReaderTheme, themeChoice } = useReaderTheme();

const rootSurface = computed(() =>
  route.meta.readerTheme === 'setting'
    ? resolveReaderThemeSurface(themeChoice.value)
    : { background: '#f4eee4', colorScheme: 'light' as const },
);

useHead(() => ({
  htmlAttrs: {
    style: `--moelian-root-bg:${rootSurface.value.background};--moelian-color-scheme:${rootSurface.value.colorScheme};`,
  },
}));

watch(
  () => route.meta.readerTheme,
  (mode) => {
    if (mode === 'setting') {
      applyReaderTheme(themeChoice.value);
    } else {
      void theme.change('light');
    }
  },
  { immediate: true },
);
</script>

<template>
  <VApp
    :data-site-theme="themeKey"
    :class="[
      'site-page-layout',
      route.meta.layoutClass,
      {
        'with-bottom-nav': isMobile,
      },
    ]"
  >
    <SiteThemeAmbient v-if="themeConfig.ambientEffect === 'snow'" />
    <SiteThemePullSwitch v-if="hasSeasonalTheme" />
    <AppDrawer />
    <Transition name="fade">
      <BaseNav />
    </Transition>
    <VMain>
      <slot />
    </VMain>
    <BackToTop v-if="!route.meta.readerTheme" />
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
    <DesktopFooter v-if="!route.meta.hideFooter" />
    <SiteSectionNav v-if="isMobile" bottom />
  </VApp>
</template>

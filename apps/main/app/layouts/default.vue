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

const route = useRoute();
const { hasSeasonalTheme, themeKey, themeConfig } = useSiteTheme();
useLayoutRootSurface();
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
    <ClientOnly>
      <SiteThemeAmbient v-if="themeConfig.ambientEffect === 'snow'" />
    </ClientOnly>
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

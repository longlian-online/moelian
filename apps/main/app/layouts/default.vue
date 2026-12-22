<script setup lang="ts">
defineSlots<{ default(): unknown }>();
defineOptions({ name: 'DefaultLayout' });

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
const nuxtError = useError();
const activeLayoutClass = computed(() => (nuxtError.value ? undefined : route.meta.layoutClass));
const showBackToTop = computed(() => Boolean(nuxtError.value) || !route.meta.readerTheme);
const showFooter = computed(() => Boolean(nuxtError.value) || !route.meta.hideFooter);
const { hasSeasonalTheme, themeKey, themeConfig } = useSiteTheme();
useLayoutRootSurface();
</script>

<template>
  <VApp :data-site-theme="themeKey" :class="['site-page-layout', activeLayoutClass]">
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
    <BackToTop v-if="showBackToTop" />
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
    <DesktopFooter v-if="showFooter" />
    <SiteSectionNav bottom />
  </VApp>
</template>

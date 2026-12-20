<script setup lang="ts">
defineSlots<{ default(): unknown }>();
defineOptions({ name: 'ReaderLayout' });

const { isMobile } = useDevice();
const accountDialogStore = useUserAccountDialogStore();
const theme = useTheme();
const route = useRoute();
const { applyReaderTheme, themeChoice } = useReaderTheme();

const rootSurface = computed(() => {
  if (route.meta.readerTheme === 'manga') {
    return { background: '#121212', colorScheme: 'dark' as const };
  }
  if (route.meta.readerTheme === 'novel') {
    return resolveReaderThemeSurface(themeChoice.value);
  }
  return { background: '#f4eee4', colorScheme: 'light' as const };
});

useHead(() => ({
  htmlAttrs: {
    style: `--moelian-root-bg:${rootSurface.value.background};--moelian-color-scheme:${rootSurface.value.colorScheme};`,
  },
}));

watch(
  () => route.meta.readerTheme,
  (mode) => {
    if (mode === 'novel') {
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
    data-site-theme="default"
    :class="{
      'mobile-novel-reader-layout': isMobile && route.meta.readerTheme === 'novel',
      'manga-reader-layout': route.meta.readerTheme === 'manga',
    }"
  >
    <VMain>
      <slot />
    </VMain>
    <Tip />
    <LazyUserAccountDialog v-if="accountDialogStore.hasOpened" />
  </VApp>
</template>

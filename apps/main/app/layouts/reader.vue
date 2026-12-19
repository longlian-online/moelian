<script setup lang="ts">
defineSlots<{ default(): unknown }>();
defineOptions({ name: 'ReaderLayout' });

const { isMobile } = useDevice();
const accountDialogStore = useUserAccountDialogStore();
const theme = useTheme();
const route = useRoute();
const { applyReaderTheme, themeChoice } = useReaderTheme();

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

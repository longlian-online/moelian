<script setup lang="ts">
defineSlots<{ default(): unknown }>();
defineOptions({ name: 'ReaderLayout' });

const { isMobile } = useDevice();
const accountDialogStore = useUserAccountDialogStore();
const route = useRoute();
useLayoutRootSurface();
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

<script setup lang="ts">
defineSlots<{ default(): unknown }>();
defineOptions({ name: 'ReaderLayout' });

const accountDialogStore = useUserAccountDialogStore();
const route = useRoute();
useLayoutRootSurface();
</script>

<template>
  <VApp
    :class="{
      'novel-reader-layout': route.meta.readerTheme === 'novel',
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

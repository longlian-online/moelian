<script setup lang="ts">
defineOptions({
  name: 'ReaderSettingPage',
});

definePageMeta({
  readerTheme: 'setting',
  hideFooter: true,
});

usePageSeo({
  indexable: false,
  title: '设置 - 阅读器设置',
});
</script>

<template>
  <ReaderSettings />
</template>

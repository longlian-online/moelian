<script setup lang="ts">
defineOptions({
  name: 'ReaderSettingPage',
});

definePageMeta({
  readerTheme: 'setting',
  hideFooter: true,
});

useSeoMeta({
  title: `设置 - 阅读器设置 - ${siteMeta.name}`,
});
</script>

<template>
  <ReaderSettings />
</template>

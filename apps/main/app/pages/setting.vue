<script setup lang="ts">
defineOptions({
  name: 'ReaderSettingPage',
});

definePageMeta({
  readerTheme: 'setting',
  hideFooter: true,
});

useSeoMeta({
  robots: SEO_ROBOTS.noindex,
  title: `设置 - 阅读器设置 - ${siteMeta.name}`,
});
</script>

<template>
  <ReaderSettings />
</template>

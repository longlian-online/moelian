<template>
  <ReaderSettings />
</template>

<script setup lang="ts">
defineOptions({
  name: 'ReaderSettingPage',
});

definePageMeta({
  readerTheme: 'setting',
  hideFooter: true,
});

useHead({
  title: '设置 - 阅读器设置',
});
</script>

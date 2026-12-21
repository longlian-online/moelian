<script setup lang="ts">
defineOptions({
  name: 'ReaderSettingPage',
});

definePageMeta({
  readerTheme: 'setting',
  hideFooter: true,
});

defineRouteRules({
  ssr: false,
  headers: {
    'cache-control': 'public, max-age=0, s-maxage=300',
    'x-robots-tag': 'noindex, follow',
  },
});

useSeoMeta({
  robots: 'noindex, follow',
  title: `设置 - 阅读器设置 - ${siteMeta.name}`,
});
</script>

<template>
  <ReaderSettings />
</template>

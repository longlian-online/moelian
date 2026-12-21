<script setup lang="ts">
defineOptions({
  name: 'MangaListPage',
});

definePageMeta({
  layoutClass: 'bookshelf-layout',
});

defineRouteRules({
  cache: { swr: true, maxAge: 180, staleMaxAge: 3600 },
});

useHead({
  meta: [
    {
      name: 'keywords',
      content:
        '百合, 百合漫画,夢怜龍華, 夢怜龙华, 百合小说, 百合轻小说, 百合漫画推荐, 百合漫画阅读, 百合漫画更新',
    },
  ],
});
useSeoMeta({
  title: `${siteMeta.name} - 漫画列表`,
  description: siteMeta.description,
  ogTitle: `${siteMeta.name} - 漫画列表`,
  ogDescription: siteMeta.description,
});
</script>

<template>
  <BookshelfHome content-type="manga" />
</template>

<script setup lang="ts">
defineOptions({
  name: 'NovelListPage',
});

definePageMeta({
  layoutClass: 'bookshelf-layout',
});

const { isMobile } = useDevice();

useHead({
  meta: [
    {
      name: 'keywords',
      content:
        '百合, 百合小说, 夢怜龍華, 夢怜龙华, 百合轻小说, 百合小说推荐, 百合小说阅读, 百合小说更新',
    },
  ],
});
useSeoMeta({
  title: `${siteMeta.name} - 小说列表`,
  description: siteMeta.description,
  ogTitle: `${siteMeta.name} - 小说列表`,
  ogDescription: siteMeta.description,
});
</script>

<template>
  <BookshelfHome content-type="novel" :mobile="isMobile" />
</template>

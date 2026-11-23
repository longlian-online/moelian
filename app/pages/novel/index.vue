<script setup lang="ts">
import { siteMeta } from '~/utils/siteMeta';

defineOptions({
  name: 'NovelListPage',
});

const { isMobile } = useDevice();

useHead({
  title: `${siteMeta.name} - 小说列表`,
  meta: [
    {
      name: 'description',
      content: siteMeta.description,
    },
    {
      name: 'keywords',
      content:
        '百合, 百合小说, 夢怜龍華, 夢怜龙华, 百合轻小说, 百合小说推荐, 百合小说阅读, 百合小说更新',
    },
  ],
});
useSeoMeta({
  ogTitle: `${siteMeta.name} - 小说列表`,
  ogDescription: siteMeta.description,
  twitterTitle: `${siteMeta.name} - 小说列表`,
  twitterDescription: siteMeta.description,
});
</script>

<template>
  <BookshelfHome content-type="novel" :mobile="isMobile" />
</template>

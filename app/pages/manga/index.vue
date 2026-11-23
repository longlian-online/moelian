<script setup lang="ts">
import { siteMeta } from '~/utils/siteMeta';

defineOptions({
  name: 'MangaListPage',
});

useHead({
  title: `${siteMeta.name} - 漫画列表`,
  meta: [
    {
      name: 'description',
      content: siteMeta.description,
    },
    {
      name: 'keywords',
      content:
        '百合, 百合漫画,夢怜龍華, 夢怜龙华, 百合小说, 百合轻小说, 百合漫画推荐, 百合漫画阅读, 百合漫画更新',
    },
  ],
});
useSeoMeta({
  ogTitle: `${siteMeta.name} - 漫画列表`,
  ogDescription: siteMeta.description,
  twitterTitle: `${siteMeta.name} - 漫画列表`,
  twitterDescription: siteMeta.description,
});
const { isMobile } = useDevice();
</script>

<template>
  <BookshelfHome content-type="manga" :mobile="isMobile" />
</template>

<style scoped>
.card-item-wrapper {
  padding: 8px !important;
  box-sizing: border-box;
}

.my-custom-list .v-list-item {
  min-height: unset !important; /* 移除最小高度限制 */
  padding-top: 2px !important; /* 减小顶部内边距 */
  padding-bottom: 2px !important; /* 减小底部内边距 */
}
</style>

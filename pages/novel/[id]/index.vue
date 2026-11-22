<template>
  <WorkDetail :mobile="isMobile" recommended-title="推荐小说" content-type="novel" />
</template>

<script setup lang="ts">
import { WorkDetailParams } from '~/shared/dto/web/work';

defineOptions({
  name: 'NovelDetailPage',
});

definePageMeta({
  validate: (route) => WorkDetailParams.safeParse(route.params).success,
});
const { isMobile } = useDevice();
</script>

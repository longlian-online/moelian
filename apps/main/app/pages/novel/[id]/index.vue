<script setup lang="ts">
import { PublicWorkIdParamsSchema } from '@moelian/contracts/public';

defineOptions({
  name: 'NovelDetailPage',
});

definePageMeta({
  validate: (route) => PublicWorkIdParamsSchema.safeParse(route.params).success,
});
const { isMobile } = useDevice();
</script>

<template>
  <WorkDetail :mobile="isMobile" recommended-title="推荐小说" content-type="novel" />
</template>

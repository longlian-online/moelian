<script setup lang="ts">
import { PublicWorkIdParamsSchema } from '@moelian/contracts/public';

defineOptions({
  name: 'MangaDetailPage',
});

definePageMeta({
  validate: (route) => PublicWorkIdParamsSchema.safeParse(route.params).success,
});
const { isMobile } = useDevice();
</script>

<template>
  <WorkDetail :mobile="isMobile" recommended-title="推荐漫画" content-type="manga" />
</template>

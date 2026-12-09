<script setup lang="ts">
import { PublicWorkIdParamsSchema } from '@moelian/contracts/public';

defineOptions({
  name: 'NovelDetailPage',
});

const route = useRoute();
const parsedParams = computed(() => PublicWorkIdParamsSchema.safeParse(route.params));
const workId = computed<number | null>(() =>
  parsedParams.value.success ? parsedParams.value.data.id : null,
);
const { isMobile } = useDevice();
</script>

<template>
  <WorkDetail :work-id :mobile="isMobile" recommended-title="推荐小说" content-type="novel" />
</template>

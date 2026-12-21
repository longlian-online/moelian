<script setup lang="ts">
import { PublicWorkIdParamsSchema } from '@moelian/contracts/public';

defineOptions({
  name: 'NovelDetailPage',
});

defineRouteRules({
  cache: { swr: true, maxAge: 600, staleMaxAge: 3600 },
});

const route = useRoute();
const parsedParams = computed(() => PublicWorkIdParamsSchema.safeParse(route.params));
const workId = computed<number | null>(() =>
  parsedParams.value.success ? parsedParams.value.data.id : null,
);
</script>

<template>
  <WorkDetail :work-id recommended-title="推荐小说" content-type="novel" />
</template>

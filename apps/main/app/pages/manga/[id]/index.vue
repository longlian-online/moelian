<script setup lang="ts">
import { PublicWorkIdParamsSchema } from '@moelian/contracts/public';

defineOptions({
  name: 'MangaDetailPage',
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
  <WorkDetail :work-id recommended-title="推荐漫画" content-type="manga" />
</template>

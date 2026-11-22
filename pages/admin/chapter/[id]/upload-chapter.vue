<script setup lang="ts">
import { navigateTo } from '#imports';
import type { WorkAdminListRes } from '~/shared/dto/admin/work';

definePageMeta({ layout: 'admin' });
const route = useRoute();
const workId = Number(route.params.id);
if (!Number.isSafeInteger(workId) || workId <= 0)
  throw createError({ statusCode: 400, statusMessage: '作品ID无效' });
const { data, error, pending, refresh } = await useApiFetch<WorkAdminListRes>('/api/admin/work', {
  query: { id: workId, page: 1, limit: 1 },
});
const work = computed(() => data.value?.data?.list[0]);
useHead({
  title: computed(() => (work.value ? `上传章节 - ${work.value.title}` : '上传章节')),
});
</script>

<template>
  <v-container>
    <div class="d-flex align-center justify-space-between mb-4 flex-wrap ga-3">
      <h1 class="text-headline-small">
        {{ work ? `${work.title} · 上传章节` : '上传章节' }}
      </h1>
      <v-btn variant="text" :to="`/admin/chapter/${workId}`" prepend-icon="mdi-arrow-left"
        >返回章节列表</v-btn
      >
    </div>
    <v-progress-linear v-if="pending" indeterminate color="primary" />
    <v-alert v-else-if="error || data?.code !== 0" type="error" variant="tonal"
      >无法加载作品信息。<v-btn variant="text" @click="refresh()">重试</v-btn></v-alert
    >
    <ChapterImportPanel
      v-else-if="work"
      :key="work.id"
      :work-id="work.id"
      :content-type="work.content_type"
      @completed="navigateTo(`/admin/chapter/${workId}`)"
    />
    <v-alert v-else type="warning" variant="tonal">作品不存在或已删除。</v-alert>
  </v-container>
</template>

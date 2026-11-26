<script setup lang="ts">
import dayjs from 'dayjs';

import type { PageResponse } from '#shared/dto';
import type { FeedbackListItem } from '#shared/dto/feedback';

defineOptions({ name: 'AdminFeedbackPage' });
definePageMeta({ layout: 'admin' });
useHead({ title: '意见反馈 - 管理后台' });

const page = ref(1);
const limit = 20;
const { data, status, error, refresh } = await useApiFetch<PageResponse<FeedbackListItem>>(
  '/api/admin/feedback',
  { query: { page, limit }, lazy: true },
);
const loading = computed(() => status.value === 'pending');
const rows = computed(() => (error.value ? [] : (data.value?.data?.list ?? [])));
const pageCount = computed(() => Math.ceil((data.value?.data?.total ?? 0) / limit));
const headers = [
  { title: '提交时间', key: 'createdAt', width: '24%', sortable: false },
  { title: '意见内容', key: 'content', width: '52%', sortable: false },
  { title: '联系方式', key: 'contact', width: '24%', sortable: false },
];
</script>

<template>
  <v-container>
    <div class="d-flex align-center justify-space-between mb-4">
      <h1 class="text-h5 font-weight-bold">意见反馈</h1>
      <v-btn
        variant="outlined"
        prepend-icon="mdi-refresh"
        :loading
        :disabled="loading"
        @click="refresh()"
        >刷新</v-btn
      >
    </div>
    <v-data-table
      class="feedback-table"
      :headers
      :items="rows"
      :items-per-page="-1"
      :loading
      loading-text="正在加载反馈…"
      hide-default-footer
    >
      <template #[`item.createdAt`]="{ item }">{{
        dayjs(item.createdAt).format('YYYY-MM-DD HH:mm')
      }}</template>
      <template #[`item.content`]="{ item }"
        ><div class="feedback-text">{{ item.content }}</div></template
      >
      <template #[`item.contact`]="{ item }">{{ item.contact ?? '未填写' }}</template>
      <template #no-data>
        <span v-if="error" role="status">反馈加载失败，请刷新重试</span>
        <span v-else>暂无反馈</span>
      </template>
    </v-data-table>
    <v-pagination
      v-if="pageCount > 1"
      v-model="page"
      class="mt-4"
      :length="pageCount"
      :total-visible="5"
      :disabled="loading"
    />
  </v-container>
</template>

<style scoped>
.feedback-table :deep(table) {
  table-layout: fixed;
}
.feedback-table :deep(td) {
  padding-block: 12px;
  vertical-align: middle;
  overflow-wrap: anywhere;
}
.feedback-text {
  white-space: pre-wrap;
}
@media (max-width: 600px) {
  .feedback-table :deep(td),
  .feedback-table :deep(th) {
    padding-inline: 8px;
  }
}
</style>

<script setup lang="ts">
import type { AdminWorkReaderClassificationSummaryRes } from '#shared/dto/reader-classification';
import type { ApiResponse } from '#shared/types/api';

const props = defineProps<{
  workId: number;
  workTitle: string;
}>();

defineOptions({ name: 'ReaderClassificationSummaryDialog' });

const open = ref(false);
const loading = ref(false);
const loadFailed = ref(false);
const summary = ref<AdminWorkReaderClassificationSummaryRes | null>(null);

const headers = [
  { title: '题材标签', key: 'content', sortable: false },
  { title: '总次数', key: 'total', align: 'end' as const, sortable: false },
  { title: '首章', key: 'firstChapter', align: 'end' as const, sortable: false },
  { title: '连载末章', key: 'serialLatestChapter', align: 'end' as const, sortable: false },
  { title: '已完结末章', key: 'completedLastChapter', align: 'end' as const, sortable: false },
];

const loadSummary = async () => {
  loading.value = true;
  loadFailed.value = false;
  try {
    const response = await $fetch<ApiResponse<AdminWorkReaderClassificationSummaryRes>>(
      `/api/admin/work/${props.workId}/reader-classification`,
    );
    if (response.code !== 0 || !response.data) throw new Error('汇总加载失败');
    summary.value = response.data;
  } catch {
    loadFailed.value = true;
  } finally {
    loading.value = false;
  }
};

watch(open, (visible) => {
  if (visible) {
    void loadSummary();
  }
});
</script>

<template>
  <v-btn
    stacked
    prepend-icon="mdi-tag-heart-outline"
    text="读者分类"
    size="x-small"
    variant="text"
    color="secondary"
    @click="open = true"
  />

  <v-dialog v-model="open" max-width="760" scrollable>
    <v-card>
      <v-card-title class="d-flex align-center justify-space-between">
        <span class="text-truncate">读者分类汇总 · {{ workTitle }}</span>
        <div class="d-flex align-center ga-1">
          <v-btn
            icon="mdi-refresh"
            size="small"
            variant="text"
            :loading
            aria-label="刷新汇总"
            @click="loadSummary"
          />
          <v-btn
            icon="mdi-close"
            size="small"
            variant="text"
            aria-label="关闭弹窗"
            @click="open = false"
          />
        </div>
      </v-card-title>
      <v-divider />

      <v-card-text class="pa-4">
        <div v-if="loading && !summary" class="d-flex justify-center py-8">
          <v-progress-circular indeterminate color="primary" />
        </div>

        <div v-else-if="loadFailed" class="text-center py-8">
          <div class="text-body-2 text-medium-emphasis mb-3">汇总数据加载失败，请重试</div>
          <v-btn variant="outlined" color="primary" size="small" @click="loadSummary">重试</v-btn>
        </div>

        <template v-else-if="summary">
          <div class="d-flex flex-wrap align-center ga-2 mb-4">
            <v-chip size="small" variant="tonal" color="primary">
              {{ summary.serialStatus === 'Completed' ? '已完结' : '连载中' }}
            </v-chip>
            <span class="text-caption text-medium-emphasis">当前正式标签（仅人工维护）：</span>
            <template v-if="summary.officialTags.length">
              <v-chip
                v-for="tag in summary.officialTags"
                :key="tag"
                size="x-small"
                variant="outlined"
              >
                {{ tag }}
              </v-chip>
            </template>
            <span v-else class="text-caption text-medium-emphasis">暂无</span>
          </div>

          <v-row dense class="mb-4">
            <v-col cols="6" sm="3">
              <v-sheet border rounded class="pa-3 text-center">
                <div class="text-caption text-medium-emphasis">有效提交总数</div>
                <div class="text-h6 font-weight-bold">{{ summary.totals.all }}</div>
              </v-sheet>
            </v-col>
            <v-col cols="6" sm="3">
              <v-sheet border rounded class="pa-3 text-center">
                <div class="text-caption text-medium-emphasis">首章</div>
                <div class="text-h6 font-weight-bold">{{ summary.totals.firstChapter }}</div>
              </v-sheet>
            </v-col>
            <v-col cols="6" sm="3">
              <v-sheet border rounded class="pa-3 text-center">
                <div class="text-caption text-medium-emphasis">连载末章</div>
                <div class="text-h6 font-weight-bold">
                  {{ summary.totals.serialLatestChapter }}
                </div>
              </v-sheet>
            </v-col>
            <v-col cols="6" sm="3">
              <v-sheet border rounded class="pa-3 text-center">
                <div class="text-caption text-medium-emphasis">已完结末章</div>
                <div class="text-h6 font-weight-bold">
                  {{ summary.totals.completedLastChapter }}
                </div>
              </v-sheet>
            </v-col>
          </v-row>

          <div class="mb-4">
            <div class="d-flex align-center justify-space-between mb-2">
              <div class="text-subtitle-2 font-weight-bold">结局统计</div>
              <span class="text-caption text-medium-emphasis">仅统计已完结作品末章有效提交</span>
            </div>
            <div class="d-flex flex-wrap ga-2">
              <v-chip
                v-for="ending in summary.endings"
                :key="ending.content"
                variant="tonal"
                color="primary"
              >
                {{ ending.content }}：{{ ending.count }} 次
              </v-chip>
            </div>
          </div>

          <div>
            <div class="d-flex align-center justify-space-between mb-2">
              <div class="text-subtitle-2 font-weight-bold">题材标签统计</div>
              <span class="text-caption text-medium-emphasis"
                >多选题材，各标签次数之和可大于提交总数</span
              >
            </div>
            <v-data-table
              :headers
              :items="summary.genres"
              :items-per-page="-1"
              density="compact"
              hide-default-footer
            >
              <template #[`item.content`]="{ item }">
                <span>{{ item.content }}</span>
                <v-chip v-if="item.deleted" size="x-small" class="ms-2" variant="outlined">
                  已删除
                </v-chip>
              </template>
              <template #no-data>暂无读者分类提交</template>
            </v-data-table>
          </div>
        </template>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

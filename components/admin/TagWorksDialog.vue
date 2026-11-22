<template>
  <v-dialog v-model="dialog" max-width="920" scrollable>
    <template #activator="{ props: activatorProps }">
      <v-btn
        icon="mdi-plus-box-multiple-outline"
        size="x-small"
        variant="text"
        color="primary"
        :title="`管理标签「${tagContent}」的作品`"
        v-bind="activatorProps"
      ></v-btn>
    </template>

    <v-card :title="`管理「${tagContent}」的作品`">
      <template #append>
        <v-btn icon="mdi-close" elevation="0" @click="dialog = false"></v-btn>
      </template>

      <v-card-text>
        <v-row dense class="mb-2">
          <v-col cols="12" sm="4">
            <v-text-field
              v-model="filter.title"
              label="标题"
              variant="outlined"
              density="compact"
              hide-details
              clearable
              prepend-inner-icon="mdi-magnify"
            ></v-text-field>
          </v-col>
          <v-col cols="12" sm="4">
            <v-select
              v-model="filter.contentType"
              label="类型"
              :items="contentTypeItems"
              variant="outlined"
              density="compact"
              hide-details
              clearable
            ></v-select>
          </v-col>
          <v-col cols="12" sm="4">
            <v-select
              :model-value="filter.bound"
              :items="boundItems"
              label="绑定状态"
              variant="outlined"
              density="compact"
              hide-details
              clearable
              @update:model-value="filter.bound = $event ?? null"
            ></v-select>
          </v-col>
        </v-row>

        <v-data-table-server
          v-model:sort-by="sortBy"
          :items="workList"
          :headers="headers"
          :items-length="totalItems"
          :items-per-page="-1"
          hide-default-footer
          :loading="isPending"
          loading-text="正在加载作品..."
          no-data-text="没有找到匹配的作品"
        >
          <template #[`item.select`]="{ item }">
            <v-checkbox-btn
              :model-value="isChecked(item)"
              :indeterminate="false"
              @update:model-value="(checked: boolean | null) => toggleSelect(item, !!checked)"
            ></v-checkbox-btn>
          </template>

          <template #[`item.title`]="{ item }">
            <div class="d-flex align-center ga-2">
              <span
                class="status-dot"
                :class="item.status === 'Enable' ? 'status-dot--enable' : 'status-dot--disable'"
              ></span>
              <span class="text-truncate" :title="item.title">
                {{ item.title }}
              </span>
            </div>
          </template>

          <template #[`item.content_type`]="{ item }">
            {{ item.content_type === 'Manga' ? '漫画' : '小说' }}
          </template>

          <template #[`item.bound`]="{ item }">
            <v-chip size="x-small" :color="isBound(item) ? 'success' : 'grey'" variant="tonal">
              {{ isBound(item) ? '已绑定' : '未绑定' }}
            </v-chip>
          </template>
        </v-data-table-server>

        <div v-if="pageCount > 1" class="text-center pt-4">
          <v-pagination
            v-model="page"
            :length="pageCount"
            density="compact"
            active-color="primary"
            :total-visible="5"
          ></v-pagination>
        </div>
      </v-card-text>

      <v-divider></v-divider>

      <v-card-actions class="pa-4">
        <span class="text-body-2">
          <template v-if="hasChanges">
            <span v-if="bindIds.length" class="text-success"> 新增 {{ bindIds.length }} 件 </span>
            <span v-if="bindIds.length && unbindIds.length" class="text-grey"> · </span>
            <span v-if="unbindIds.length" class="text-error"> 解绑 {{ unbindIds.length }} 件 </span>
          </template>
          <span v-else class="text-grey">没有待保存的更改</span>
        </span>
        <v-spacer></v-spacer>
        <v-btn text="取消" variant="plain" :disabled="submitting" @click="dialog = false"></v-btn>
        <v-btn
          color="primary"
          variant="tonal"
          :loading="submitting"
          :disabled="submitting || !hasChanges"
          @click="handleSubmit"
        >
          保存更改
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { debounce } from 'radash';

import type { WorkAdminListItem, WorkAdminListRes } from '~/shared/dto/admin/work';
import type { ApiResponse } from '~/shared/types/api';

const props = defineProps<{
  tagId: number;
  tagContent: string;
}>();

const emit = defineEmits<{
  changed: [];
}>();

type BoundFilter = boolean | null;

/** 与服务端 TagSyncWorksReq 的上限保持一致 */
const MAX_PENDING = 500;

const { $tip } = useNuxtApp();

const dialog = ref(false);
const submitting = ref(false);
const page = ref(1);
const limit = 10;
const sortBy = ref<Array<{ key: string; order: 'asc' | 'desc' }>>([]);

/** 勾选状态即绑定状态：记录被改动过的作品，值为改动后的目标状态 */
const pending = ref(new Map<number, boolean>());

const filter = reactive<{
  title: string;
  contentType: 'Manga' | 'Novel' | null;
  bound: BoundFilter;
}>({
  title: '',
  contentType: null,
  bound: null,
});
const appliedFilter = ref<{
  title: string;
  contentType: 'Manga' | 'Novel' | null;
  bound: BoundFilter;
}>({
  title: '',
  contentType: null,
  bound: null,
});

const contentTypeItems = [
  { title: '漫画', value: 'Manga' },
  { title: '小说', value: 'Novel' },
];

const boundItems = [
  { title: '已绑定', value: true },
  { title: '未绑定', value: false },
];

const headers = [
  { title: '', key: 'select', sortable: false, width: '48px' },
  { title: 'ID', key: 'id', width: '88px' },
  { title: '标题', key: 'title' },
  { title: '类型', key: 'content_type', width: '88px' },
  { title: '作者', key: 'author', width: '140px' },
  { title: '绑定', key: 'bound', width: '96px' },
] as const;

const sortKey = computed(() => sortBy.value[0]?.key);
const sortOrder = computed(() => sortBy.value[0]?.order);

const {
  data: workData,
  refresh: refreshList,
  pending: isPending,
} = useApiFetch<WorkAdminListRes>('/api/admin/work', {
  query: computed(() => ({
    page: page.value,
    limit,
    title: appliedFilter.value.title || undefined,
    contentType: appliedFilter.value.contentType || undefined,
    boundToTagId: props.tagId,
    boundToTag: appliedFilter.value.bound === null ? undefined : String(appliedFilter.value.bound),
    sortBy: sortKey.value,
    sortOrder: sortOrder.value,
  })),
  immediate: false,
  watch: false,
});

const workList = computed(() => workData.value?.data?.list || []);
const totalItems = computed(() => workData.value?.data?.total || 0);
const pageCount = computed(() => Math.ceil(totalItems.value / limit));

const isBound = (item: WorkAdminListItem) => item.tags.includes(props.tagContent);

/** 服务端返回的绑定状态，叠加本地未提交的改动 */
const isChecked = (item: WorkAdminListItem) => pending.value.get(item.id) ?? isBound(item);

const bindIds = computed(() =>
  [...pending.value.entries()].filter(([, bound]) => bound).map(([id]) => id),
);
const unbindIds = computed(() =>
  [...pending.value.entries()].filter(([, bound]) => !bound).map(([id]) => id),
);
const hasChanges = computed(() => pending.value.size > 0);

const toggleSelect = (item: WorkAdminListItem, checked: boolean) => {
  const bound = isBound(item);
  if (checked === bound) {
    pending.value.delete(item.id);
    return;
  }
  if (pending.value.size >= MAX_PENDING) {
    $tip(`一次最多保存 ${MAX_PENDING} 项改动`, {
      color: 'warning',
      icon: 'mdi-alert-circle',
    });
    return;
  }
  pending.value.set(item.id, checked);
};

const resetFilters = () => {
  filter.title = '';
  filter.contentType = null;
  filter.bound = null;
  appliedFilter.value = { title: '', contentType: null, bound: null };
};

watch(
  filter,
  debounce({ delay: 300 }, () => {
    appliedFilter.value = { ...filter };
    if (page.value !== 1) {
      page.value = 1;
    } else {
      refreshList();
    }
  }),
  { deep: true },
);

/** 翻页时重新拉取当前页数据 */
watch(page, () => refreshList());

/** 排序变化后回到第一页再拉取 */
watch(sortBy, () => {
  if (page.value !== 1) {
    page.value = 1;
  } else {
    refreshList();
  }
});

/** 每次打开都重置筛选、分页、排序和未提交的改动 */
watch(dialog, (open) => {
  if (!open) return;
  resetFilters();
  sortBy.value = [];
  pending.value.clear();
  if (page.value !== 1) {
    page.value = 1;
  } else {
    refreshList();
  }
});

/** 提交勾选结果；失败时保留未提交的改动，便于原地重试 */
const handleSubmit = async () => {
  if (!hasChanges.value) return;
  submitting.value = true;
  try {
    const response = await $fetch<ApiResponse<{ added: number; removed: number }>>(
      `/api/admin/tag/${props.tagId}/works`,
      {
        method: 'PATCH',
        body: {
          bindings: [...pending.value.entries()].map(([workId, bound]) => ({
            workId,
            bound,
          })),
        },
      },
    );
    if (response.code !== 0 || !response.data) {
      throw new Error(response.message || '保存失败');
    }

    const { added, removed } = response.data;
    const parts: string[] = [];
    if (added > 0) parts.push(`绑定 ${added} 件`);
    if (removed > 0) parts.push(`解绑 ${removed} 件`);
    $tip(parts.length ? parts.join('，') : '没有变化', {
      color: 'success',
      icon: 'mdi-check-circle',
    });

    pending.value.clear();
    await refreshList();
    emit('changed');
  } catch (err) {
    const message = err instanceof Error ? err.message : '保存失败';
    $tip(message, { color: 'error', icon: 'mdi-alert-circle' });
  } finally {
    submitting.value = false;
  }
};
</script>

<style scoped>
.status-dot {
  display: inline-block;
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.status-dot--enable {
  background: rgb(var(--v-theme-success));
}

.status-dot--disable {
  background: rgb(var(--v-theme-warning));
}
</style>

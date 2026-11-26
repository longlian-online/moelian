<script setup lang="ts">
import { RateLimitSettings } from '#shared/dto/rate-limit';
import type { RateLimitPolicyItem } from '#shared/dto/rate-limit';
import { ErrorMap } from '#shared/errors';
import type { ApiResponse } from '#shared/types/api';

defineOptions({ name: 'AdminRateLimitsPage' });
definePageMeta({ layout: 'admin' });
useHead({ title: '接口限流 - 管理后台' });

const { $tip } = useNuxtApp();
const { data, status, error, refresh } = await useApiFetch<Array<RateLimitPolicyItem>>(
  '/api/admin/rate-limits',
  { lazy: true },
);
const rules = computed(() => (error.value ? [] : (data.value?.data ?? [])));
const headers = [
  { title: '接口', key: 'label', sortable: false },
  { title: '当前规则', key: 'effective', sortable: false },
  { title: '操作', key: 'actions', sortable: false },
];

const editing = ref<RateLimitPolicyItem>();
const windowSeconds = ref('');
const maxRequests = ref('');
const saving = ref(false);

const edit = (rule: RateLimitPolicyItem) => {
  editing.value = rule;
  windowSeconds.value = String(rule.effective.windowSeconds);
  maxRequests.value = String(rule.effective.maxRequests);
};

const save = async (reset = false) => {
  const rule = editing.value;
  if (!rule || saving.value) return;

  const result = RateLimitSettings.safeParse({
    windowSeconds: Number(windowSeconds.value),
    maxRequests: Number(maxRequests.value),
  });
  if (!reset && !result.success) {
    $tip('时间窗口和请求次数都必须填写有效的正整数。', {
      color: 'error',
      icon: 'mdi-alert-circle',
    });
    return;
  }

  saving.value = true;
  try {
    const url = `/api/admin/rate-limits/${encodeURIComponent(rule.scope)}`;
    const response = reset
      ? await $fetch<ApiResponse<null>>(url, { method: 'DELETE' })
      : await $fetch<ApiResponse<null>>(url, { method: 'PUT', body: result.data });
    if (response.code !== 0) {
      if (response.code === ErrorMap.UNAUTHORIZED.code) await navigateTo('/login');
      throw new Error(response.message);
    }
    editing.value = undefined;
    $tip(reset ? '已恢复默认限流规则' : '限流规则已保存', { color: 'success' });
    await refresh();
  } catch (cause) {
    $tip(cause instanceof Error ? cause.message : '限流规则保存失败', {
      color: 'error',
      icon: 'mdi-alert-circle',
    });
  } finally {
    saving.value = false;
  }
};
</script>

<template>
  <v-container>
    <div class="d-flex align-center justify-space-between mb-4">
      <h1 class="text-h5 font-weight-bold">接口限流</h1>
      <v-btn
        variant="outlined"
        prepend-icon="mdi-refresh"
        :loading="status === 'pending'"
        :disabled="saving"
        @click="refresh()"
      >
        刷新
      </v-btn>
    </div>

    <v-data-table
      :headers
      :items="rules"
      item-value="scope"
      :loading="status === 'pending'"
      loading-text="正在加载限流规则…"
      :items-per-page="-1"
      hide-default-footer
    >
      <template #[`item.label`]="{ item }">
        <div>{{ item.label }}</div>
        <code>{{ item.method }} {{ item.path }}</code>
      </template>
      <template #[`item.effective`]="{ item }">
        每个 IP 每 {{ item.effective.windowSeconds }} 秒最多 {{ item.effective.maxRequests }} 次
        <div class="text-caption">{{ item.customized ? '自定义' : '默认' }}</div>
      </template>
      <template #[`item.actions`]="{ item }">
        <v-btn variant="text" @click="edit(item)">编辑</v-btn>
      </template>
      <template #no-data>
        <span v-if="error" role="status">规则加载失败，请刷新重试</span>
        <span v-else>暂无限流规则</span>
      </template>
    </v-data-table>

    <v-dialog
      :model-value="Boolean(editing)"
      :persistent="saving"
      max-width="480"
      @update:model-value="!$event && (editing = undefined)"
    >
      <v-card v-if="editing" :title="editing.label">
        <v-form @submit.prevent="save()">
          <v-card-text>
            <v-text-field
              v-model="windowSeconds"
              label="时间窗口（秒）"
              type="number"
              min="1"
              step="1"
              :disabled="saving"
              :hint="`默认 ${editing.defaults.windowSeconds} 秒`"
              persistent-hint
            />
            <v-text-field
              v-model="maxRequests"
              label="每个 IP 在窗口内的最大请求次数"
              type="number"
              min="1"
              step="1"
              :disabled="saving"
              :hint="`默认 ${editing.defaults.maxRequests} 次`"
              persistent-hint
            />
          </v-card-text>
          <v-card-actions class="flex-wrap">
            <v-btn v-if="editing.customized" :disabled="saving" @click="save(true)">
              恢复默认
            </v-btn>
            <v-spacer />
            <v-btn :disabled="saving" @click="editing = undefined">取消</v-btn>
            <v-btn color="primary" type="submit" :loading="saving">保存</v-btn>
          </v-card-actions>
        </v-form>
      </v-card>
    </v-dialog>
  </v-container>
</template>

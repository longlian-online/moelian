<script setup lang="ts">
import type { VInfiniteScroll } from 'vuetify/components';

import type { WorkLoadEvent } from '~/types/work-pagination';

withDefaults(
  defineProps<{
    revision: string | number;
    loadingText?: string;
    emptyText?: string;
  }>(),
  {
    loadingText: '正在加载更多作品…',
    emptyText: '已经看到最后一本了',
  },
);
const emit = defineEmits<{ load: [event: WorkLoadEvent] }>();
defineSlots<{ default(): unknown }>();

const scroller = useTemplateRef<InstanceType<typeof VInfiniteScroll>>('scroller');
const reset = (side?: 'start' | 'end' | 'both') => {
  scroller.value?.reset(side);
};
defineExpose({ reset });
</script>

<template>
  <VInfiniteScroll
    ref="scroller"
    :key="revision"
    class="work-infinite"
    :margin="240"
    @load="emit('load', $event)"
  >
    <slot />
    <template #loading>
      <div class="work-load-status" role="status">
        <VProgressCircular indeterminate :size="20" :width="2" aria-hidden="true" />{{
          loadingText
        }}
      </div>
    </template>
    <template #empty
      ><div class="work-load-status work-end-note" role="status">
        {{ emptyText }}
      </div></template
    >
    <template #error="{ props: retryProps }"
      ><VBtn v-bind="retryProps" variant="text" class="work-load-status"
        >加载失败，点击重试</VBtn
      ></template
    >
  </VInfiniteScroll>
</template>

<style scoped>
.work-infinite {
  width: 100%;
  min-width: 0;
  overflow: visible;
}
.work-infinite :deep(.v-infinite-scroll__side:first-child) {
  display: none;
}
.work-infinite :deep(.v-infinite-scroll__side:last-child) {
  padding: 0;
}
.work-load-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 18px 12px;
  color: var(--work-status-color, #6d5749);
  font-size: 13px;
}
.work-end-note {
  padding: 16px 12px 4px;
  font-family: 'Noto Serif SC', 'Songti SC', serif;
  font-size: 12px;
  letter-spacing: 0.1em;
}
</style>

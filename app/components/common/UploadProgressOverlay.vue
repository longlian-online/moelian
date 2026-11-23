<script setup lang="ts">
// 定义组件接收的属性（Props）
const props = withDefaults(
  defineProps<{
    /** 控制遮罩是否显示的布尔值 (用于 v-model) */
    modelValue: boolean;
    /** 上传进度 (0-100) */
    progress?: number;
    /** 上传速度文本 */
    speed?: string;
    /** 自定义状态文本 */
    message?: string;
  }>(),
  {
    progress: 0,
    speed: '0 MB/s',
    message: '',
  },
);

// 定义组件发出的事件 (Emits)
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  cancel: [];
}>();

defineSlots<{ default?(): unknown }>();

const statusText = computed(() => {
  if (props.message) {
    return props.message;
  }
  if (props.progress >= 100) {
    // 当进度达到 100% 时，表示文件传输已完成
    // 此时的延迟是服务器在处理（校验、写入、索引）
    return '上传完成，等待服务器处理和校验...';
  } else if (props.progress > 0) {
    // 进度在 0% 到 100% 之间
    return '正在上传中，喝杯咖啡吧☕';
  } else {
    // 进度为 0% 或初始状态
    return '正在准备上传，请稍候...';
  }
});

const statusColor = computed(() => {
  if (props.progress >= 100) {
    // 进度达到 100% 后，切换颜色
    return '#FFC107';
  } else {
    return 'white';
  }
});

const progressColor = computed(() => {
  if (props.progress >= 100) {
    // 进度达到 100% 后，切换颜色
    return 'warning';
  } else {
    return 'primary';
  }
});
</script>

<template>
  <v-dialog
    :model-value
    max-width="450"
    aria-label="上传进度"
    persistent
    @update:model-value="emit('update:modelValue', $event)"
  >
    <v-sheet
      class="pa-6 d-flex flex-column align-center"
      color="grey-darken-1"
      elevation="5"
      rounded="xl"
    >
      <v-progress-circular indeterminate color="primary" size="64" />
      <div class="mb-4 text-title-medium text-white">
        <div :style="{ color: statusColor }">{{ statusText }}</div>
      </div>
      <v-progress-linear
        :model-value="progress"
        :color="progressColor"
        height="30"
        rounded
        striped
        class="w-100"
      >
        <template #default>
          <span class="font-weight-bold text-body-small text-white pa-2"> {{ progress }}% </span>
        </template>
      </v-progress-linear>

      <slot />
      <div class="mt-2 text-body-small d-flex align-center justify-end w-100" style="color: orange">
        <div v-if="speed" style="font-size: 16px">当前速度：{{ speed }}</div>
        <v-spacer />
        <v-btn color="error" variant="text" style="font-size: 16px" @click="emit('cancel')">
          取消上传
        </v-btn>
      </div>
    </v-sheet>
  </v-dialog>
</template>

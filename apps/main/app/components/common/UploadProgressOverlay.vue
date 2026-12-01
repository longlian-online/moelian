<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    progress?: number;
    speed?: string;
    message?: string;
  }>(),
  {
    progress: 0,
    speed: '0 MB/s',
    message: '',
  },
);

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
    return '上传完成，等待服务器处理和校验...';
  } else if (props.progress > 0) {
    return '正在上传中，喝杯咖啡吧☕';
  } else {
    return '正在准备上传，请稍候...';
  }
});

const statusColor = computed(() => {
  if (props.progress >= 100) {
    return '#FFC107';
  } else {
    return 'white';
  }
});

const progressColor = computed(() => {
  if (props.progress >= 100) {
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
      elevation="8"
      rounded="xl"
    >
      <v-progress-circular indeterminate color="primary" size="64" />
      <div class="mb-4 text-subtitle-1 text-white">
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
          <span class="font-weight-bold text-caption text-white pa-2"> {{ progress }}% </span>
        </template>
      </v-progress-linear>

      <slot />
      <div class="mt-2 text-caption d-flex align-center justify-end w-100" style="color: orange">
        <div v-if="speed" style="font-size: 16px">当前速度：{{ speed }}</div>
        <v-spacer />
        <v-btn color="error" variant="text" style="font-size: 16px" @click="emit('cancel')">
          取消上传
        </v-btn>
      </div>
    </v-sheet>
  </v-dialog>
</template>

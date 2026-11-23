<script setup lang="ts">
defineProps<{ state?: string; progress?: number; error?: string }>();
</script>

<template>
  <div class="d-flex align-center ga-2 mt-1" aria-live="polite">
    <v-chip
      v-if="state === 'Uploaded'"
      color="success"
      variant="tonal"
      size="x-small"
      prepend-icon="mdi-check"
      >上传成功</v-chip
    >
    <template v-else-if="state === 'Uploading'">
      <v-progress-linear
        :model-value="progress ?? 0"
        :indeterminate="progress === undefined"
        color="primary"
        rounded
        height="4"
        aria-label="文件上传进度"
      />
      <span class="text-body-small text-no-wrap">{{
        progress === undefined ? '上传中' : `${progress}%`
      }}</span>
    </template>
    <template v-else-if="state === 'Failed'">
      <v-icon color="error" size="20">mdi-alert-circle</v-icon
      ><span class="text-body-small text-error">{{ error || '上传失败，请重试' }}</span>
    </template>
    <v-chip v-else-if="state === 'Verifying'" color="warning" variant="tonal" size="x-small">
      待校验
    </v-chip>
    <v-chip v-else color="grey" variant="tonal" size="x-small">待上传</v-chip>
  </div>
</template>

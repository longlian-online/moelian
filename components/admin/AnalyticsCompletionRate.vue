<script setup lang="ts">
defineProps<{ value: number | null }>();
</script>

<template>
  <div class="completion-rate">
    <v-progress-linear
      v-if="value !== null"
      class="completion-rate-bar"
      :model-value="value * 100"
      aria-label="阅读完成率"
      color="primary"
      height="6"
      rounded
    />
    <span>{{ value === null ? '—' : `${(value * 100).toFixed(1)}%` }}</span>
  </div>
</template>

<style scoped>
.completion-rate {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
.completion-rate-bar {
  width: 64px;
  flex-shrink: 0;
}
</style>

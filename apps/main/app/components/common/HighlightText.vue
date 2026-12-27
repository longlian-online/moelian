<script setup lang="ts">
import type { HighlightSegment } from '@moelian/contracts/common';

const props = defineProps<{
  segments: Array<HighlightSegment>;
}>();
</script>

<template>
  <template v-for="segment in props.segments" :key="segment.offset">
    <mark v-if="segment.highlighted" class="moelian-search-mark">{{ segment.text }}</mark>
    <template v-else>{{ segment.text }}</template>
  </template>
</template>

<style scoped>
.moelian-search-mark {
  background: var(--moelian-highlight-bg, #fbe4cd);
  color: var(--moelian-highlight-color, #9f4118);
  border-radius: 3px;
  padding: 0 2px;
  font-weight: inherit;
  box-decoration-break: clone;
}
</style>

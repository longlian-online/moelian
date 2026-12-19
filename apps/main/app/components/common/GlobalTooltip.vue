<script setup lang="ts">
import type { GlobalTooltipLocation } from '~/composables/useGlobalTooltip';

defineProps<{
  target: HTMLElement;
  text: string;
  location: GlobalTooltipLocation;
}>();

defineOptions({ name: 'GlobalTooltip' });

const visible = defineModel<boolean>({ required: true });
</script>

<template>
  <VTooltip
    v-model="visible"
    :target
    :location
    :open-on-hover="false"
    :open-on-focus="false"
    :open-on-click="false"
    max-width="400"
    content-class="custom-tooltip-box"
  >
    {{ text }}
  </VTooltip>
</template>

<style scoped>
/* 这里的选择器需要作用到 Teleport 至 overlay 的全局 tooltip 容器。 */
:global(.custom-tooltip-box),
:global(.custom-tooltip-box > *),
:global(.v-overlay__content:has(.custom-tooltip-box)),
:global(.v-tooltip > .v-overlay__content) {
  max-width: 400px !important;
  width: auto !important;
}

:global(.custom-tooltip-box) {
  white-space: normal !important;
  word-break: break-word !important;
  word-wrap: break-word !important;
  overflow-wrap: break-word !important;
  text-align: center;
  display: block !important;
  box-sizing: border-box !important;
}
</style>

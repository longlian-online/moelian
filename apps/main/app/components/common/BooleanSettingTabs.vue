<script setup lang="ts">
defineProps<{
  title: string;
  options: Array<{ value: boolean; label: string; disabled?: boolean }>;
}>();

const value = defineModel<boolean>({ required: true });
</script>

<template>
  <div>
    <VCardTitle class="pa-0">{{ title }}</VCardTitle>
    <VTabs v-model="value" color="primary" grow :aria-label="title">
      <VTab
        v-for="option in options"
        :key="String(option.value)"
        :value="option.value"
        :disabled="option.disabled"
      >
        {{ option.label }}
      </VTab>
    </VTabs>
  </div>
</template>

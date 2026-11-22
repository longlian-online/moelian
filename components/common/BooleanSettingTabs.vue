<template>
  <div>
    <v-card-title class="pa-0">{{ title }}</v-card-title>
    <v-tabs v-model="value" color="primary" grow :aria-label="title">
      <v-tab
        v-for="option in options"
        :key="String(option.value)"
        :value="option.value"
        :disabled="option.disabled"
      >
        {{ option.label }}
      </v-tab>
    </v-tabs>
  </div>
</template>

<script setup lang="ts">
const value = defineModel<boolean>({ required: true });

defineProps<{
  title: string;
  options: { value: boolean; label: string; disabled?: boolean }[];
}>();
</script>

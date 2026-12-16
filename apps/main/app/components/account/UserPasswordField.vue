<script setup lang="ts">
defineProps<{
  label?: string;
  name?: string;
  placeholder?: string;
  prependInnerIcon?: string;
  errorMessages?: string | Array<string>;
  disabled?: boolean;
  autocomplete?: 'new-password' | 'current-password';
}>();

const password = defineModel<string>({ required: true });
const visible = ref(false);
</script>

<template>
  <v-text-field
    v-model="password"
    :label="label ?? '密码'"
    :name="name ?? 'password'"
    :placeholder
    :prepend-inner-icon="prependInnerIcon ?? 'mdi-lock-outline'"
    :type="visible ? 'text' : 'password'"
    :autocomplete="autocomplete ?? 'new-password'"
    :disabled
    :error-messages
    :maxlength="64"
    color="#c47c4e"
    density="comfortable"
    variant="outlined"
    rounded="lg"
    hide-details="auto"
    required
  >
    <template #append-inner>
      <v-btn
        :icon="visible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
        :aria-label="visible ? '隐藏密码' : '显示密码'"
        :disabled
        density="compact"
        variant="text"
        color="#8b7561"
        size="small"
        type="button"
        @click="visible = !visible"
      />
    </template>
  </v-text-field>
</template>

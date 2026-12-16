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
const fieldId = useId();
</script>

<template>
  <div class="account-field">
    <label class="account-label" :for="fieldId">{{ label ?? '密码' }}</label>
    <v-text-field
      :id="fieldId"
      v-model="password"
      :name="name ?? 'password'"
      :placeholder="placeholder ?? '请输入密码'"
      :prepend-inner-icon
      :type="visible ? 'text' : 'password'"
      :autocomplete="autocomplete ?? 'new-password'"
      :disabled
      :error-messages
      :maxlength="64"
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
  </div>
</template>

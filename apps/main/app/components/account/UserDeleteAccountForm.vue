<script setup lang="ts">
import { z } from 'zod';

import { UserDeleteAccountBodySchema } from '@moelian/contracts/user';

const emit = defineEmits<{ deleted: [] }>();
const busy = defineModel<boolean>('busy', { required: true });

const { deleteAccount } = useUserAuthStore();
const currentPassword = ref('');
const attempted = ref(false);
const formError = ref('');

const validation = computed(() =>
  UserDeleteAccountBodySchema.safeParse({ currentPassword: currentPassword.value }),
);
const errors = computed(() =>
  attempted.value && !validation.value.success
    ? z.flattenError(validation.value.error).fieldErrors
    : {},
);

watch(currentPassword, () => {
  formError.value = '';
});

const submit = async () => {
  if (busy.value) return;
  attempted.value = true;
  formError.value = '';
  const result = validation.value;
  if (!result.success) return;

  busy.value = true;
  try {
    await deleteAccount(result.data);
    currentPassword.value = '';
    emit('deleted');
  } catch (error: unknown) {
    formError.value = resolveOrpcErrorMessage(error, '注销失败，请重试');
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <form class="account-form" novalidate :aria-busy="busy" @submit.prevent="submit">
    <p class="account-danger-note">
      <v-icon icon="mdi-alert-circle-outline" size="16" aria-hidden="true" />
      <span>注销后无法恢复</span>
    </p>

    <UserPasswordField
      v-model="currentPassword"
      label="当前密码"
      name="currentPassword"
      autocomplete="current-password"
      :disabled="busy"
      :error-messages="errors.currentPassword"
    />

    <p v-if="formError" class="account-form-error" role="alert">{{ formError }}</p>

    <v-btn
      type="submit"
      class="account-submit"
      color="#c84b31"
      variant="flat"
      size="large"
      rounded="lg"
      :elevation="0"
      block
      :loading="busy"
      :disabled="busy"
    >
      确认注销
    </v-btn>
  </form>
</template>

<style scoped>
.account-danger-note {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: -4px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: #b42318;
}
</style>

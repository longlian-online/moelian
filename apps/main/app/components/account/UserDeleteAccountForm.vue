<script setup lang="ts">
import { z } from 'zod';

import { UserDeleteAccountBodySchema } from '@moelian/contracts/user';

const emit = defineEmits<{ deleted: [] }>();
const busy = defineModel<boolean>('busy', { required: true });

const { deleteAccount } = useUserAuthStore();
const currentPassword = ref('');
const confirmed = ref(false);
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

watch([currentPassword, confirmed], () => {
  formError.value = '';
});

const submit = async () => {
  if (busy.value) return;
  attempted.value = true;
  formError.value = '';
  const result = validation.value;
  if (!result.success || !confirmed.value) {
    if (!confirmed.value) {
      formError.value = '请先勾选确认注销须知。';
    }
    return;
  }

  busy.value = true;
  try {
    await deleteAccount(result.data);
    currentPassword.value = '';
    confirmed.value = false;
    emit('deleted');
  } catch (error: unknown) {
    formError.value = resolveOrpcErrorMessage(error, '注销账号失败，请稍后重试。');
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <form class="account-form" novalidate :aria-busy="busy" @submit.prevent="submit">
    <p class="account-danger-box">
      注销后当前账号将立即失效并退出全部已登录设备，该操作不可撤销；原用户名和邮箱后续可重新注册。
    </p>

    <UserPasswordField
      v-model="currentPassword"
      label="当前密码"
      name="currentPassword"
      placeholder="请输入当前密码以确认本人操作"
      prepend-inner-icon="mdi-shield-alert-outline"
      autocomplete="current-password"
      :disabled="busy"
      :error-messages="errors.currentPassword"
    />

    <v-checkbox
      v-model="confirmed"
      label="我已知晓注销不可撤销，且会立即退出全部设备"
      color="#c84b31"
      density="compact"
      hide-details
      :disabled="busy"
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
      :disabled="busy || !confirmed"
    >
      确认注销账号
    </v-btn>
  </form>
</template>

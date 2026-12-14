<script setup lang="ts">
import { z } from 'zod';

import { UserChangePasswordBodySchema, UserResetPasswordBodySchema } from '@moelian/contracts/user';

const props = defineProps<{ mode: 'reset' | 'change' }>();
const emit = defineEmits<{ done: [identifier: string]; cancel: [] }>();
const api = useUserApi();
const { $tip } = useNuxtApp();
const { changePassword } = useUserAuth();
const busy = defineModel<boolean>('busy', { required: true });
const sending = ref(false);
const attempted = ref(false);
const formError = ref('');
const fields = reactive({
  email: '',
  code: '',
  currentPassword: '',
  newPassword: '',
  confirmation: '',
});
const resetting = computed(() => props.mode === 'reset');
const validation = computed(() =>
  resetting.value
    ? UserResetPasswordBodySchema.safeParse(fields)
    : UserChangePasswordBodySchema.safeParse(fields),
);
const errors = computed<Partial<Record<keyof typeof fields, Array<string>>>>(() => {
  if (!attempted.value) return {};
  const result = validation.value;
  const issues = result.success
    ? {}
    : z.flattenError<Partial<typeof fields>>(result.error).fieldErrors;
  return {
    ...issues,
    confirmation: fields.confirmation === fields.newPassword ? undefined : ['两次输入的密码不一致'],
  };
});
watch(fields, () => {
  formError.value = '';
});
const submit = async () => {
  if (busy.value || sending.value) return;
  attempted.value = true;
  const result = validation.value;
  if (!result.success || fields.newPassword !== fields.confirmation) return;
  busy.value = true;
  try {
    if ('email' in result.data) {
      await api.resetPassword({ body: result.data });
      notifyUserSessionChange();
      emit('done', result.data.email);
    } else {
      await changePassword(result.data);
      emit('done', '');
    }
  } catch (error: unknown) {
    if (extractOrpcErrorCode(error) === 'UNAUTHORIZED') {
      emit('cancel');
      $tip('登录已过期，请重新登录。', { color: 'error' });
      return;
    }
    formError.value = userErrorMessage(error);
  } finally {
    busy.value = false;
  }
};
</script>
<template>
  <form class="account-form" novalidate :aria-busy="busy" @submit.prevent="submit">
    <UserVerificationFields
      v-if="resetting"
      v-model:email="fields.email"
      v-model:code="fields.code"
      v-model:sending="sending"
      purpose="RESET_PASSWORD"
      :busy
      :email-errors="errors.email"
      :code-errors="errors.code"
    />
    <UserPasswordField
      v-else
      v-model="fields.currentPassword"
      label="原密码"
      name="currentPassword"
      placeholder="请输入原密码"
      autocomplete="current-password"
      :disabled="busy"
      :error-messages="errors.currentPassword"
    />
    <UserPasswordField
      v-model="fields.newPassword"
      label="新密码"
      name="newPassword"
      placeholder="8～64 位字母、数字或符号"
      :disabled="busy"
      :error-messages="errors.newPassword"
    />
    <UserPasswordField
      v-model="fields.confirmation"
      label="确认新密码"
      name="confirmation"
      placeholder="请再次输入新密码"
      :disabled="busy"
      :error-messages="errors.confirmation"
    />
    <p v-if="formError" role="alert" class="account-form-error">{{ formError }}</p>
    <v-btn
      type="submit"
      class="account-submit"
      size="large"
      rounded="lg"
      :elevation="0"
      block
      :disabled="busy || sending"
      :loading="busy"
    >
      {{ resetting ? '重置密码' : '保存新密码' }}
    </v-btn>
  </form>
</template>

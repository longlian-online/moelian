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
    formError.value =
      extractOrpcErrorCode(error) === 'INVALID_CREDENTIALS'
        ? '原密码错误，请重新输入。'
        : userErrorMessage(error);
  } finally {
    busy.value = false;
  }
};
</script>
<template>
  <h1>{{ resetting ? '找回密码' : '修改密码' }}</h1>
  <p class="user-intro">
    {{
      resetting ? '请输入注册邮箱，获取 6 位验证码。' : '请先验证原密码。'
    }}保存后，所有设备都需要重新登录。
  </p>
  <form class="user-form" novalidate :aria-busy="busy" @submit.prevent="submit">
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
      autocomplete="current-password"
      :disabled="busy"
      :error-messages="errors.currentPassword"
    />
    <UserPasswordField
      v-model="fields.newPassword"
      label="新密码"
      name="newPassword"
      :disabled="busy"
      :error-messages="errors.newPassword"
    />
    <p class="user-form-note">8～64 位，支持英文字母、数字和半角符号。</p>
    <UserPasswordField
      v-model="fields.confirmation"
      label="确认新密码"
      name="confirmation"
      :disabled="busy"
      :error-messages="errors.confirmation"
    />
    <p v-if="formError" role="alert" class="user-form-error">{{ formError }}</p>
    <v-btn
      type="submit"
      color="#996866"
      block
      rounded="lg"
      size="large"
      :disabled="busy || sending"
      :loading="busy"
      >{{ resetting ? '重置密码' : '保存新密码' }}</v-btn
    >
    <v-btn
      type="button"
      variant="text"
      color="#996866"
      block
      :disabled="busy"
      @click="emit('cancel')"
      >{{ resetting ? '返回登录' : '取消' }}</v-btn
    >
  </form>
</template>

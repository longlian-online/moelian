<script setup lang="ts">
import { z } from 'zod';

import {
  UserChangePasswordBodySchema,
  UserPasswordSchema,
  UserResetPasswordBodySchema,
} from '@moelian/contracts/user';

const props = defineProps<{ mode: 'reset' | 'change' }>();
const emit = defineEmits<{ done: [account: string] }>();
const busy = defineModel<boolean>('busy', { required: true });

const authStore = useUserAuthStore();
const { user } = storeToRefs(authStore);
const { changePassword, resetPassword } = authStore;

const resetFormSchema = UserResetPasswordBodySchema.extend({
  confirmation: z.string(),
}).refine((value) => value.newPassword === value.confirmation, {
  path: ['confirmation'],
  message: '两次输入的新密码不一致',
});

const changeFormSchema = UserChangePasswordBodySchema.extend({
  confirmation: z.string(),
}).refine((value) => value.newPassword === value.confirmation, {
  path: ['confirmation'],
  message: '两次输入的新密码不一致',
});

const fields = reactive({
  email: '',
  code: '',
  currentPassword: '',
  newPassword: '',
  confirmation: '',
});

const attempted = ref(false);
const formError = ref('');

const errors = computed<Record<string, Array<string> | undefined>>(() => {
  if (!attempted.value) return {};
  if (props.mode === 'reset') {
    const parsed = resetFormSchema.safeParse(fields);
    return parsed.success ? {} : z.flattenError(parsed.error).fieldErrors;
  }
  const parsed = changeFormSchema.safeParse(fields);
  return parsed.success ? {} : z.flattenError(parsed.error).fieldErrors;
});
const newPasswordError = computed(() => {
  const result = UserPasswordSchema.safeParse(fields.newPassword);
  return fields.newPassword && !result.success
    ? result.error.issues[0]?.message
    : errors.value.newPassword;
});

watch(fields, () => {
  formError.value = '';
});

const submit = async () => {
  if (busy.value) return;
  attempted.value = true;
  formError.value = '';

  if (props.mode === 'reset') {
    const parsed = resetFormSchema.safeParse(fields);
    if (!parsed.success) return;

    busy.value = true;
    try {
      const { email, code, newPassword } = parsed.data;
      await resetPassword({ email, code, newPassword });
      fields.code = '';
      fields.newPassword = '';
      fields.confirmation = '';
      emit('done', email);
    } catch (error: unknown) {
      formError.value = resolveOrpcErrorMessage(error, '重置密码失败，请稍后重试。');
    } finally {
      busy.value = false;
    }
    return;
  }

  const parsed = changeFormSchema.safeParse(fields);
  if (!parsed.success) return;

  const account = user.value?.username ?? '';
  busy.value = true;
  try {
    const { currentPassword, newPassword } = parsed.data;
    await changePassword({ currentPassword, newPassword });
    fields.currentPassword = '';
    fields.newPassword = '';
    fields.confirmation = '';
    emit('done', account);
  } catch (error: unknown) {
    formError.value = resolveOrpcErrorMessage(error, '修改密码失败，请稍后重试。');
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <form class="account-form" novalidate :aria-busy="busy" @submit.prevent="submit">
    <UserVerificationFields
      v-if="mode === 'reset'"
      v-model:email="fields.email"
      v-model:code="fields.code"
      purpose="reset_password"
      :busy
      :email-errors="errors.email"
      :code-errors="errors.code"
    />

    <UserPasswordField
      v-else
      v-model="fields.currentPassword"
      label="当前密码"
      name="currentPassword"
      placeholder="请输入当前密码"
      prepend-inner-icon="mdi-lock-outline"
      autocomplete="current-password"
      :disabled="busy"
      :error-messages="errors.currentPassword"
    />

    <UserPasswordField
      v-model="fields.newPassword"
      label="新密码"
      name="newPassword"
      placeholder="至少 8 位字母、数字或半角符号"
      prepend-inner-icon="mdi-lock-reset"
      autocomplete="new-password"
      :disabled="busy"
      :error-messages="newPasswordError"
    />

    <UserPasswordField
      v-model="fields.confirmation"
      label="确认新密码"
      name="confirmation"
      placeholder="请再次输入新密码"
      prepend-inner-icon="mdi-lock-check-outline"
      autocomplete="new-password"
      :disabled="busy"
      :error-messages="errors.confirmation"
    />

    <p v-if="formError" class="account-form-error" role="alert">{{ formError }}</p>

    <v-btn
      type="submit"
      class="account-submit"
      color="#df9462"
      variant="flat"
      size="large"
      rounded="lg"
      :elevation="0"
      block
      :loading="busy"
      :disabled="busy"
    >
      {{ mode === 'reset' ? '重置密码' : '保存新密码' }}
    </v-btn>
  </form>
</template>

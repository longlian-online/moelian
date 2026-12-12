<script setup lang="ts">
import { z } from 'zod';

import { UserPasswordSchema, UserRegisterBodySchema } from '@moelian/contracts/user';
import type { UserProfile } from '@moelian/contracts/user';

const emit = defineEmits<{ registered: [user: UserProfile] }>();
const busy = defineModel<boolean>('busy', { required: true });
const api = useUserApi();
const schema = UserRegisterBodySchema.extend({ confirmation: z.string() }).refine(
  (value) => value.password === value.confirmation,
  { path: ['confirmation'], message: '两次输入的密码不一致' },
);
const fields = reactive({ username: '', email: '', password: '', confirmation: '', code: '' });
const { conflicts, applyConflict } = useUserRegistrationChecks(fields, api.checkRegistration);
const attempted = ref(false);
const sending = ref(false);
const formError = ref('');
const validation = computed(() => schema.safeParse(fields));
const errors = computed(() =>
  attempted.value && !validation.value.success
    ? z.flattenError(validation.value.error).fieldErrors
    : {},
);
const passwordError = computed(() => {
  const result = UserPasswordSchema.safeParse(fields.password);
  return fields.password && !result.success
    ? result.error.issues[0]?.message
    : errors.value.password;
});
watch(fields, () => {
  formError.value = '';
});
const submit = async () => {
  if (busy.value || sending.value) return;
  attempted.value = true;
  const result = validation.value;
  if (!result.success || conflicts.username || conflicts.email) return;
  busy.value = true;
  formError.value = '';
  try {
    const { username, email, password, code } = result.data;
    const user = await api.register({ body: { username, email, password, code } });
    fields.password = '';
    fields.confirmation = '';
    fields.code = '';
    emit('registered', user);
  } catch (error: unknown) {
    if (!applyConflict(error)) formError.value = userErrorMessage(error);
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <form class="user-form" novalidate :aria-busy="busy" @submit.prevent="submit">
    <v-text-field
      v-model="fields.username"
      label="用户名"
      name="username"
      hint="3～24 位英文字母、数字或下划线"
      persistent-hint
      autocomplete="username"
      autocapitalize="none"
      :spellcheck="false"
      :maxlength="24"
      :disabled="busy"
      :error-messages="conflicts.username ? '该用户名已注册' : errors.username"
      variant="outlined"
      rounded="lg"
      required
    />
    <UserVerificationFields
      v-model:email="fields.email"
      v-model:code="fields.code"
      v-model:sending="sending"
      purpose="REGISTER"
      :busy
      :conflict="conflicts.email"
      :apply-conflict
      :email-errors="errors.email"
      :code-errors="errors.code"
    />
    <UserPasswordField v-model="fields.password" :disabled="busy" :error-messages="passwordError" />
    <p class="user-form-note">密码为 8～64 位，支持英文字母、数字和半角符号。</p>
    <UserPasswordField
      v-model="fields.confirmation"
      label="确认密码"
      name="confirm-password"
      :disabled="busy"
      :error-messages="errors.confirmation"
    />
    <p v-if="formError" class="user-form-error" role="alert">{{ formError }}</p>
    <v-btn
      type="submit"
      color="#996866"
      rounded="lg"
      size="large"
      block
      :loading="busy"
      :disabled="busy || sending || conflicts.username || conflicts.email"
    >
      注册
    </v-btn>
  </form>
</template>

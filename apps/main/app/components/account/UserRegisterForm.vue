<script setup lang="ts">
import { z } from 'zod';

import { UserPasswordSchema, UserRegisterBodySchema } from '@moelian/contracts/user';
import type { UserProfile } from '@moelian/contracts/user';

const emit = defineEmits<{ registered: [user: UserProfile] }>();
const busy = defineModel<boolean>('busy', { required: true });
const api = useUserApi();
const usernameId = useId();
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
  <form class="account-form" novalidate :aria-busy="busy" @submit.prevent="submit">
    <div class="account-field">
      <label class="account-label" :for="usernameId">用户名</label>
      <v-text-field
        :id="usernameId"
        v-model="fields.username"
        name="username"
        placeholder="3～24 位字母、数字或下划线"
        prepend-inner-icon="mdi-account-outline"
        autocomplete="username"
        autocapitalize="none"
        :spellcheck="false"
        :maxlength="24"
        :disabled="busy"
        :error-messages="conflicts.username ? '该用户名已注册' : errors.username"
        density="comfortable"
        variant="outlined"
        rounded="lg"
        hide-details="auto"
        required
      />
    </div>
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
    <UserPasswordField
      v-model="fields.password"
      placeholder="8～64 位字母、数字或符号"
      :disabled="busy"
      :error-messages="passwordError"
    />
    <UserPasswordField
      v-model="fields.confirmation"
      label="确认密码"
      name="confirm-password"
      placeholder="请再次输入密码"
      :disabled="busy"
      :error-messages="errors.confirmation"
    />
    <p v-if="formError" class="account-form-error" role="alert">{{ formError }}</p>
    <v-btn
      type="submit"
      class="account-submit"
      size="large"
      rounded="lg"
      :elevation="0"
      block
      :loading="busy"
      :disabled="busy || sending || conflicts.username || conflicts.email"
    >
      注册
    </v-btn>
  </form>
</template>

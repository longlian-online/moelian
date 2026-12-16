<script setup lang="ts">
import { z } from 'zod';

import { UserPasswordSchema, UserRegisterBodySchema } from '@moelian/contracts/user';
import type { UserProfile } from '@moelian/contracts/user';
import { useRegistrationChecks } from '~/lib/account/useRegistrationChecks';

const emit = defineEmits<{ registered: [user: UserProfile] }>();
const busy = defineModel<boolean>('busy', { required: true });

const { register, checkRegistration } = useUserAuthStore();

const usernameId = useId();
const registerFormSchema = UserRegisterBodySchema.extend({
  confirmation: z.string(),
}).refine((value) => value.password === value.confirmation, {
  path: ['confirmation'],
  message: '两次输入的密码不一致',
});

const fields = reactive({
  username: '',
  email: '',
  password: '',
  confirmation: '',
  code: '',
});

const { conflicts, applyConflict } = useRegistrationChecks(fields, checkRegistration);

const attempted = ref(false);
const formError = ref('');

const validation = computed(() => registerFormSchema.safeParse(fields));
const errors = computed(() =>
  attempted.value && !validation.value.success
    ? z.flattenError(validation.value.error).fieldErrors
    : {},
);
const usernameError = computed(() =>
  conflicts.username ? '该用户名已被占用' : errors.value.username,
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
  if (busy.value) return;
  attempted.value = true;
  formError.value = '';
  const result = validation.value;
  if (!result.success || conflicts.username || conflicts.email) return;

  busy.value = true;
  try {
    const { username, email, password, code } = result.data;
    const profile = await register({ username, email, password, code });
    fields.password = '';
    fields.confirmation = '';
    fields.code = '';
    emit('registered', profile);
  } catch (error: unknown) {
    if (!applyConflict(error)) {
      formError.value = resolveOrpcErrorMessage(error, '注册失败，请稍后重试。');
    }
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
        placeholder="3-24 位字母、数字或下划线"
        prepend-inner-icon="mdi-account-outline"
        autocomplete="username"
        autocapitalize="none"
        :spellcheck="false"
        :maxlength="24"
        :disabled="busy"
        :error-messages="usernameError"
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
      purpose="register"
      :busy
      :conflict="conflicts.email"
      :email-errors="errors.email"
      :code-errors="errors.code"
      :apply-conflict
    />

    <UserPasswordField
      v-model="fields.password"
      label="密码"
      placeholder="至少 8 位字母、数字或半角符号"
      prepend-inner-icon="mdi-lock-outline"
      autocomplete="new-password"
      :disabled="busy"
      :error-messages="passwordError"
    />

    <UserPasswordField
      v-model="fields.confirmation"
      label="确认密码"
      name="confirmation"
      placeholder="请再次输入密码"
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
      注册
    </v-btn>
  </form>
</template>

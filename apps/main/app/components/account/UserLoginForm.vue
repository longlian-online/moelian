<script setup lang="ts">
import { z } from 'zod';

import { UserLoginBodySchema } from '@moelian/contracts/user';

const props = defineProps<{ initialAccount?: string }>();
const emit = defineEmits<{ authenticated: [] }>();
const busy = defineModel<boolean>('busy', { required: true });

const { login } = useUserAuthStore();
const accountId = useId();
const account = ref(props.initialAccount ?? '');
const password = ref('');
const attempted = ref(false);
const formError = ref('');

const validation = computed(() =>
  UserLoginBodySchema.safeParse({ account: account.value, password: password.value }),
);
const errors = computed(() =>
  attempted.value && !validation.value.success
    ? z.flattenError(validation.value.error).fieldErrors
    : {},
);

watch(
  () => props.initialAccount,
  (value) => {
    if (value) account.value = value;
  },
);
watch([account, password], () => {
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
    await login(result.data);
    password.value = '';
    emit('authenticated');
  } catch (error: unknown) {
    formError.value = resolveOrpcErrorMessage(error, '登录失败，请稍后重试。');
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <form class="account-form" novalidate :aria-busy="busy" @submit.prevent="submit">
    <div class="account-field">
      <label class="account-label" :for="accountId">账号</label>
      <v-text-field
        :id="accountId"
        v-model="account"
        name="username"
        placeholder="请输入用户名或邮箱"
        prepend-inner-icon="mdi-account-outline"
        autocomplete="username"
        autocapitalize="none"
        :spellcheck="false"
        :maxlength="254"
        :disabled="busy"
        :error-messages="errors.account"
        density="comfortable"
        variant="outlined"
        rounded="lg"
        hide-details="auto"
        required
      />
    </div>
    <UserPasswordField
      v-model="password"
      autocomplete="current-password"
      placeholder="请输入密码"
      prepend-inner-icon="mdi-lock-outline"
      :disabled="busy"
      :error-messages="errors.password"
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
      登录
    </v-btn>
  </form>
</template>

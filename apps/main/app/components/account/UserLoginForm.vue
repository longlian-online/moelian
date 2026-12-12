<script setup lang="ts">
import { z } from 'zod';

import { UserLoginBodySchema } from '@moelian/contracts/user';

const props = defineProps<{ initialIdentifier?: string }>();
const emit = defineEmits<{ authenticated: [] }>();
const busy = defineModel<boolean>('busy', { required: true });
const { login } = useUserAuth();
const identifier = ref(props.initialIdentifier ?? '');
const password = ref('');
const attempted = ref(false);
const formError = ref('');
const validation = computed(() =>
  UserLoginBodySchema.safeParse({ identifier: identifier.value, password: password.value }),
);
const errors = computed(() =>
  attempted.value && !validation.value.success
    ? z.flattenError(validation.value.error).fieldErrors
    : {},
);
watch(
  () => props.initialIdentifier,
  (value) => {
    if (value) identifier.value = value;
  },
);
watch([identifier, password], () => {
  formError.value = '';
});

const submit = async () => {
  if (busy.value) return;
  attempted.value = true;
  const result = validation.value;
  if (!result.success) return;
  busy.value = true;
  formError.value = '';
  try {
    await login(result.data);
    password.value = '';
    emit('authenticated');
  } catch (error: unknown) {
    formError.value = userErrorMessage(error);
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <form class="user-form" novalidate :aria-busy="busy" @submit.prevent="submit">
    <v-text-field
      v-model="identifier"
      label="用户名或邮箱"
      name="username"
      autocomplete="username"
      autocapitalize="none"
      :spellcheck="false"
      :maxlength="254"
      :disabled="busy"
      :error-messages="errors.identifier"
      variant="outlined"
      rounded="lg"
      hide-details="auto"
      required
    />
    <UserPasswordField
      v-model="password"
      autocomplete="current-password"
      :disabled="busy"
      :error-messages="errors.password"
    />
    <p v-if="formError" class="user-form-error" role="alert">{{ formError }}</p>
    <v-btn
      type="submit"
      color="#996866"
      rounded="lg"
      size="large"
      block
      :loading="busy"
      :disabled="busy"
    >
      登录
    </v-btn>
  </form>
</template>

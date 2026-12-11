<script setup lang="ts">
import { z } from 'zod';

import { ReaderLoginBodySchema } from '@moelian/contracts/reader';
import type { ReaderAuthResponse } from '@moelian/contracts/reader';

const emit = defineEmits<{ authenticated: [auth: ReaderAuthResponse] }>();
const busy = defineModel<boolean>('busy', { required: true });
const api = useReaderApi();
const identifier = ref('');
const password = ref('');
const attempted = ref(false);
const formError = ref('');
const validation = computed(() =>
  ReaderLoginBodySchema.safeParse({ identifier: identifier.value, password: password.value }),
);
const errors = computed(() =>
  attempted.value && !validation.value.success
    ? z.flattenError(validation.value.error).fieldErrors
    : {},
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
    const auth = await api.login({ body: result.data });
    password.value = '';
    emit('authenticated', auth);
  } catch (error: unknown) {
    formError.value = readerErrorMessage(error);
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <form class="reader-form" novalidate :aria-busy="busy" @submit.prevent="submit">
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
    <ReaderPasswordField
      v-model="password"
      autocomplete="current-password"
      :disabled="busy"
      :error-messages="errors.password"
    />
    <p v-if="formError" class="reader-form-error" role="alert">{{ formError }}</p>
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

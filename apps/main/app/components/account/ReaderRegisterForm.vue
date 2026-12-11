<script setup lang="ts">
import { z } from 'zod';

import {
  ReaderEmailSchema,
  ReaderPasswordSchema,
  ReaderRegisterBodySchema,
} from '@moelian/contracts/reader';
import type { ReaderAuthResponse, ReaderCodeResponse } from '@moelian/contracts/reader';

const emit = defineEmits<{ authenticated: [auth: ReaderAuthResponse] }>();
const busy = defineModel<boolean>('busy', { required: true });
const api = useReaderApi();
const schema = ReaderRegisterBodySchema.extend({ confirmation: z.string() }).refine(
  (value) => value.password === value.confirmation,
  { path: ['confirmation'], message: '两次输入的密码不一致' },
);
const fields = reactive({ username: '', email: '', password: '', confirmation: '', code: '' });
const { conflicts, applyConflict } = useReaderRegistrationChecks(fields, api.checkRegistration);
const attempted = ref(false);
const emailAttempted = ref(false);
const sending = ref(false);
const remaining = ref(0);
const delivery = ref<ReaderCodeResponse['delivery'] | null>(null);
const codeError = ref('');
const formError = ref('');
let active = true;
let countdown: ReturnType<typeof setInterval> | undefined;
const validation = computed(() => schema.safeParse(fields));
const errors = computed(() =>
  attempted.value && !validation.value.success
    ? z.flattenError(validation.value.error).fieldErrors
    : {},
);
const emailError = computed(() => {
  if (conflicts.email) return '该邮箱已注册';
  const result = ReaderEmailSchema.safeParse(fields.email);
  return emailAttempted.value && !result.success
    ? result.error.issues[0]?.message
    : errors.value.email;
});
const passwordError = computed(() => {
  const result = ReaderPasswordSchema.safeParse(fields.password);
  return fields.password && !result.success
    ? result.error.issues[0]?.message
    : errors.value.password;
});
watch(fields, () => {
  formError.value = '';
});
watch(
  () => fields.email,
  () => {
    delivery.value = null;
    codeError.value = '';
    fields.code = '';
  },
);
onBeforeUnmount(() => {
  active = false;
  clearInterval(countdown);
});

const startCountdown = (seconds: number) => {
  clearInterval(countdown);
  const deadline = Date.now() + seconds * 1000;
  remaining.value = seconds;
  countdown = setInterval(() => {
    remaining.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    if (remaining.value === 0) clearInterval(countdown);
  }, 1000);
};

const sendCode = async () => {
  if (sending.value || remaining.value > 0 || busy.value || conflicts.email) return;
  emailAttempted.value = true;
  const email = ReaderEmailSchema.safeParse(fields.email);
  if (!email.success) return;
  sending.value = true;
  delivery.value = null;
  codeError.value = '';
  try {
    const result = await api.sendCode({ body: { email: email.data } });
    if (!active) return;
    delivery.value = result.delivery;
    startCountdown(result.resendAfterSeconds);
  } catch (error: unknown) {
    if (!applyConflict(error)) {
      codeError.value = readerErrorMessage(error, '验证码发送失败，请稍后重试。');
    }
  } finally {
    sending.value = false;
  }
};

const submit = async () => {
  if (busy.value || sending.value) return;
  attempted.value = true;
  const result = validation.value;
  if (!result.success || conflicts.username || conflicts.email) return;
  busy.value = true;
  formError.value = '';
  try {
    const { username, email, password, code } = result.data;
    const auth = await api.register({ body: { username, email, password, code } });
    fields.password = '';
    fields.confirmation = '';
    emit('authenticated', auth);
  } catch (error: unknown) {
    if (!applyConflict(error)) formError.value = readerErrorMessage(error);
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <form class="reader-form" novalidate :aria-busy="busy" @submit.prevent="submit">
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
    <v-text-field
      v-model="fields.email"
      label="邮箱"
      name="email"
      type="email"
      autocomplete="email"
      autocapitalize="none"
      :spellcheck="false"
      :maxlength="254"
      :disabled="busy || sending"
      :error-messages="emailError"
      variant="outlined"
      rounded="lg"
      hide-details="auto"
      required
    />
    <div class="reader-code-row">
      <v-text-field
        v-model="fields.code"
        label="邮箱验证码"
        name="code"
        inputmode="numeric"
        autocomplete="one-time-code"
        :maxlength="6"
        :disabled="busy"
        :error-messages="errors.code"
        variant="outlined"
        rounded="lg"
        hide-details="auto"
        required
      />
      <v-btn
        type="button"
        variant="outlined"
        color="#996866"
        rounded="lg"
        height="56"
        :loading="sending"
        :disabled="busy || sending || remaining > 0 || conflicts.email"
        @click="sendCode"
      >
        {{ remaining > 0 ? `${remaining} 秒后重发` : '获取验证码' }}
      </v-btn>
    </div>
    <p v-if="codeError" class="reader-form-error" role="alert">{{ codeError }}</p>
    <p v-else-if="delivery === 'file'" class="reader-form-note" role="status">
      验证码在本地收件箱（.local/mail），请打开最新文件查看。
    </p>
    <p v-else-if="delivery === 'smtp'" class="reader-form-note" role="status">
      邮件服务已接收验证码邮件，请检查收件箱和垃圾邮件。
    </p>
    <ReaderPasswordField
      v-model="fields.password"
      :disabled="busy"
      :error-messages="passwordError"
    />
    <p class="reader-form-note">密码为 8～64 位，支持英文字母、数字和半角符号。</p>
    <ReaderPasswordField
      v-model="fields.confirmation"
      label="确认密码"
      name="confirm-password"
      :disabled="busy"
      :error-messages="errors.confirmation"
    />
    <p v-if="formError" class="reader-form-error" role="alert">{{ formError }}</p>
    <v-btn
      type="submit"
      color="#996866"
      rounded="lg"
      size="large"
      block
      :loading="busy"
      :disabled="busy || sending || conflicts.username || conflicts.email"
    >
      注册并登录
    </v-btn>
  </form>
</template>

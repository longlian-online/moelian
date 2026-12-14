<script setup lang="ts">
import { UserEmailSchema } from '@moelian/contracts/user';
import type { UserCodeBody, UserCodeStatus } from '@moelian/contracts/user';
import { pollUserCode } from '~/utils/userCodePolling';

const props = defineProps<{
  purpose: UserCodeBody['purpose'];
  busy: boolean;
  conflict?: boolean;
  emailErrors?: Array<string>;
  codeErrors?: Array<string>;
  applyConflict?: (error: unknown) => boolean;
}>();
const emailValue = defineModel<string>('email', { required: true });
const code = defineModel<string>('code', { required: true });
const sending = defineModel<boolean>('sending', { required: true });
const api = useUserApi();
const emailId = useId();
const codeId = useId();
const processed = ref(false);
const emailAttempted = ref(false);
const remaining = ref(0);
let current: AbortController | undefined;
const delivery = ref<Extract<UserCodeStatus, { status: 'SENT' }>['delivery'] | null>(null);
const codeError = ref('');

let countdown: ReturnType<typeof setInterval> | undefined;
const emailError = computed(() => {
  if (props.conflict) return '该邮箱已注册';
  const result = UserEmailSchema.safeParse(emailValue.value);
  return emailAttempted.value && !result.success
    ? result.error.issues[0]?.message
    : props.emailErrors;
});

watch(
  () => emailValue.value,
  () => {
    current?.abort();
    clearInterval(countdown);
    remaining.value = 0;
    sending.value = false;
    processed.value = false;
    delivery.value = null;
    codeError.value = '';
    code.value = '';
  },
);
onBeforeUnmount(() => {
  current?.abort();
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
  if (sending.value || remaining.value > 0 || props.busy || props.conflict) return;
  emailAttempted.value = true;
  const email = UserEmailSchema.safeParse(emailValue.value);
  if (!email.success) return;
  const controller = new AbortController();
  current = controller;
  const { signal } = controller;
  sending.value = true;
  processed.value = false;
  delivery.value = null;
  codeError.value = '';
  code.value = '';
  try {
    const { requestId, resendAfterSeconds } = await api.sendCode(
      { body: { email: email.data, purpose: props.purpose } },
      { signal },
    );
    signal.throwIfAborted();
    startCountdown(resendAfterSeconds);
    const result = await pollUserCode(
      (querySignal) => api.codeStatus({ body: { requestId } }, { signal: querySignal }),
      signal,
      resendAfterSeconds,
    );
    signal.throwIfAborted();
    if (result?.status === 'SENT') {
      delivery.value = result.delivery;
    } else if (result?.status === 'PROCESSED') {
      processed.value = true;
    } else if (result?.status === 'FAILED') {
      clearInterval(countdown);
      remaining.value = 0;
      codeError.value = '验证码发送失败，请重新获取。';
    } else {
      codeError.value = '暂未确认发送结果，请检查邮箱或重新获取。';
    }
  } catch (error: unknown) {
    if (!signal.aborted && !props.applyConflict?.(error)) {
      codeError.value = userErrorMessage(error, '验证码发送失败，请稍后重试。');
    }
  } finally {
    if (!signal.aborted) sending.value = false;
  }
};
</script>
<template>
  <div class="account-field">
    <label class="account-label" :for="emailId">邮箱</label>
    <v-text-field
      :id="emailId"
      v-model="emailValue"
      name="email"
      type="email"
      placeholder="请输入邮箱"
      prepend-inner-icon="mdi-email-outline"
      autocomplete="email"
      autocapitalize="none"
      :spellcheck="false"
      :maxlength="254"
      :disabled="busy"
      :error-messages="emailError"
      density="comfortable"
      variant="outlined"
      rounded="lg"
      hide-details="auto"
      required
    />
  </div>
  <div class="account-field">
    <label class="account-label" :for="codeId">邮箱验证码</label>
    <div class="account-code-row">
      <v-text-field
        :id="codeId"
        v-model="code"
        name="code"
        placeholder="请输入 6 位验证码"
        inputmode="numeric"
        autocomplete="one-time-code"
        :maxlength="6"
        :disabled="busy"
        :error-messages="props.codeErrors"
        density="comfortable"
        variant="outlined"
        rounded="lg"
        hide-details="auto"
        required
      />
      <v-btn
        type="button"
        variant="outlined"
        color="#c47c4e"
        rounded="lg"
        height="48"
        :loading="sending && !remaining"
        :disabled="busy || sending || remaining > 0 || props.conflict"
        @click="sendCode"
      >
        {{ remaining > 0 ? `${remaining} 秒后重发` : '获取验证码' }}
      </v-btn>
    </div>
  </div>
  <p v-if="codeError" class="account-form-error" role="alert">{{ codeError }}</p>
  <p v-else-if="sending" class="account-form-note" role="status">验证码正在发送，请稍候。</p>
  <p v-else-if="delivery === 'file'" class="account-form-note" role="status">
    验证码在本地收件箱（.local/mail），请打开最新文件查看。
  </p>
  <p v-else-if="delivery === 'smtp'" class="account-form-note" role="status">
    邮件服务已接收验证码邮件，请检查收件箱和垃圾邮件。
  </p>

  <p v-else-if="processed" class="account-form-note" role="status">
    如果该邮箱已注册且账号可用，请查收重置密码邮件。
  </p>
</template>

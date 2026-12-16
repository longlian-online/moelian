<script setup lang="ts">
import { UserEmailSchema } from '@moelian/contracts/user';
import type { UserCodePurpose } from '@moelian/contracts/user';

const props = defineProps<{
  purpose: UserCodePurpose;
  busy?: boolean;
  conflict?: boolean;
  emailErrors?: string | Array<string>;
  codeErrors?: string | Array<string>;
  applyConflict?: (error: unknown) => boolean;
}>();

const emailValue = defineModel<string>('email', { required: true });
const code = defineModel<string>('code', { required: true });

const { sendVerificationCode } = useUserAuthStore();

const emailId = useId();
const codeId = useId();

const emailAttempted = ref(false);
const sending = ref(false);
const sent = ref(false);
const remaining = ref(0);
const codeError = ref('');

let currentController: AbortController | undefined;
let countdownTimer: ReturnType<typeof setInterval> | undefined;

const emailError = computed(() => {
  if (props.conflict) return '该邮箱已注册';
  const result = UserEmailSchema.safeParse(emailValue.value);
  return emailAttempted.value && !result.success
    ? result.error.issues[0]?.message
    : props.emailErrors;
});

const statusNote = computed(() => {
  if (sending.value) return '正在发送验证码，请稍候…';
  if (!sent.value) return '';
  return props.purpose === 'reset_password'
    ? '如果该邮箱已注册且账号可用，验证码已发送至邮箱。'
    : '验证码已发送，请查收邮箱（若未收到请查看垃圾邮件）。';
});

const clearCountdown = () => {
  if (countdownTimer !== undefined) {
    clearInterval(countdownTimer);
    countdownTimer = undefined;
  }
};

const startCountdown = (seconds: number) => {
  clearCountdown();
  const deadline = Date.now() + seconds * 1000;
  remaining.value = seconds;
  countdownTimer = setInterval(() => {
    remaining.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    if (remaining.value === 0) clearCountdown();
  }, 1000);
};

watch(
  () => emailValue.value,
  () => {
    currentController?.abort();
    clearCountdown();
    remaining.value = 0;
    sending.value = false;
    sent.value = false;
    codeError.value = '';
    code.value = '';
  },
);

onBeforeUnmount(() => {
  currentController?.abort();
  clearCountdown();
});

const sendCode = async () => {
  if (sending.value || remaining.value > 0 || props.busy || props.conflict) return;
  emailAttempted.value = true;
  const parsedEmail = UserEmailSchema.safeParse(emailValue.value);
  if (!parsedEmail.success) return;

  const controller = new AbortController();
  currentController = controller;
  sending.value = true;
  sent.value = false;
  codeError.value = '';

  try {
    const { resendAfterSeconds } = await sendVerificationCode(
      { email: parsedEmail.data, purpose: props.purpose },
      { signal: controller.signal },
    );
    if (controller.signal.aborted) return;
    sent.value = true;
    startCountdown(resendAfterSeconds);
  } catch (error: unknown) {
    if (!controller.signal.aborted && !props.applyConflict?.(error)) {
      codeError.value = resolveOrpcErrorMessage(error, '验证码发送失败，请稍后重试。');
    }
  } finally {
    if (!controller.signal.aborted) {
      sending.value = false;
    }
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
        :loading="sending"
        :disabled="busy || sending || remaining > 0 || props.conflict"
        @click="sendCode"
      >
        {{ remaining > 0 ? `${remaining} 秒后重发` : '获取验证码' }}
      </v-btn>
    </div>
  </div>

  <p v-if="codeError" class="account-form-error" role="alert">{{ codeError }}</p>
  <p v-else-if="statusNote" class="account-form-note" role="status">{{ statusNote }}</p>
</template>

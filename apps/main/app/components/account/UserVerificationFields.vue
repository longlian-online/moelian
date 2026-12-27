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
const tip = useTip();

const emailAttempted = ref(false);
const sending = ref(false);
const remaining = ref(0);
const requested = ref(false);
const codeError = ref('');

let currentController: AbortController | undefined;
let countdownTimer: ReturnType<typeof setInterval> | undefined;

const emailError = computed(() => {
  if (props.conflict) return '邮箱已注册';
  const result = UserEmailSchema.safeParse(emailValue.value);
  return emailAttempted.value && !result.success
    ? result.error.issues[0]?.message
    : props.emailErrors;
});

const clearCountdown = () => {
  if (countdownTimer !== undefined) {
    clearInterval(countdownTimer);
    countdownTimer = undefined;
  }
};

const startCountdown = (seconds: number) => {
  clearCountdown();
  const deadline = performance.now() + seconds * 1000;
  remaining.value = seconds;
  countdownTimer = setInterval(() => {
    remaining.value = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    if (remaining.value === 0) clearCountdown();
  }, 1000);
};

watch(
  () => emailValue.value,
  () => {
    currentController?.abort();
    clearCountdown();
    remaining.value = 0;
    requested.value = false;
    sending.value = false;
    codeError.value = '';
    code.value = '';
  },
);

watch(
  () => code.value,
  () => {
    codeError.value = '';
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
  codeError.value = '';

  try {
    const { resendAfterSeconds } = await sendVerificationCode(
      { email: parsedEmail.data, purpose: props.purpose },
      { signal: controller.signal },
    );
    if (controller.signal.aborted) return;
    requested.value = true;
    startCountdown(resendAfterSeconds);
    tip.success(
      props.purpose === 'reset_password'
        ? '若邮箱已注册，请留意验证码邮件'
        : '正在发送验证码，请留意邮箱',
    );
  } catch (error: unknown) {
    if (!controller.signal.aborted && !props.applyConflict?.(error)) {
      codeError.value = resolveOrpcErrorMessage(error, '发送失败，请重试');
    }
  } finally {
    if (!controller.signal.aborted) {
      sending.value = false;
    }
  }
};
</script>

<template>
  <VTextField
    v-model="emailValue"
    label="邮箱"
    name="email"
    type="email"
    prepend-inner-icon="mdi:email-outline"
    autocomplete="email"
    autocapitalize="none"
    :spellcheck="false"
    :maxlength="254"
    :disabled="busy"
    :error-messages="emailError"
    color="#c47c4e"
    density="comfortable"
    variant="outlined"
    rounded="lg"
    hide-details="auto"
    required
  />

  <div class="account-code-row">
    <VTextField
      v-model="code"
      label="验证码"
      name="code"
      placeholder="6 位数字"
      prepend-inner-icon="mdi:shield-key-outline"
      inputmode="numeric"
      autocomplete="one-time-code"
      :maxlength="6"
      :disabled="busy"
      :error-messages="props.codeErrors"
      color="#c47c4e"
      density="comfortable"
      variant="outlined"
      rounded="lg"
      hide-details="auto"
      required
    />
    <VBtn
      type="button"
      variant="outlined"
      color="#c47c4e"
      rounded="lg"
      height="48"
      min-width="108"
      :loading="sending"
      :disabled="busy || sending || remaining > 0 || props.conflict"
      @click="sendCode"
    >
      <template v-if="remaining > 0">
        <VIcon start icon="mdi:check" size="16" />
        {{ remaining }}s
      </template>
      <template v-else>{{ requested ? '重新发送' : '获取验证码' }}</template>
    </VBtn>
  </div>

  <p v-if="codeError" class="account-form-error" role="alert">{{ codeError }}</p>
  <p v-else-if="requested && !remaining && !sending" class="text-caption text-medium-emphasis">
    没收到验证码？请检查垃圾邮件，或重新发送。
  </p>
</template>

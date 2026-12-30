<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    fullscreen?: boolean;
    retrying?: boolean;
    retryAfterSeconds?: number | null;
    scope?: 'ip' | 'global' | null;
    homeLabel?: string;
    hideHome?: boolean;
  }>(),
  {
    retryAfterSeconds: null,
    scope: 'ip',
    homeLabel: '返回首页',
  },
);

const emit = defineEmits<{ retry: []; home: [] }>();

const DEFAULT_RETRY_SECONDS = 60;
const COUNTDOWN_TICK_MS = 250;

const initialSeconds = computed(() => {
  const value = props.retryAfterSeconds;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.ceil(value);
  }
  return DEFAULT_RETRY_SECONDS;
});

const remainingSeconds = ref(initialSeconds.value);
const isGlobalScope = computed(() => props.scope === 'global');

const heading = computed(() =>
  isGlobalScope.value ? '站点当前访问人数较多' : '翻阅太快啦，休息一下吧',
);

const subtitle = computed(() =>
  isGlobalScope.value
    ? '为了保障大家都能稳定流畅阅读，系统正在短暂排队限流，倒计时结束后将自动为您刷新。'
    : '检测到短时间内连续切换了较多章节，稍作休息即可继续阅读，倒计时结束后将自动刷新。',
);

let deadlineMonoMs: number | null = null;
let autoRetried = false;
let timerId: ReturnType<typeof setInterval> | null = null;

const stopTimer = () => {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
};

const startCountdown = (seconds: number) => {
  stopTimer();
  remainingSeconds.value = seconds;
  autoRetried = false;
  if (!import.meta.client) return;

  deadlineMonoMs = performance.now() + seconds * 1000;
  timerId = setInterval(() => {
    if (deadlineMonoMs === null) return;
    const nextRemaining = Math.max(0, Math.ceil((deadlineMonoMs - performance.now()) / 1000));
    remainingSeconds.value = nextRemaining;
    if (nextRemaining === 0) {
      stopTimer();
      if (!autoRetried) {
        autoRetried = true;
        emit('retry');
      }
    }
  }, COUNTDOWN_TICK_MS);
};

onMounted(() => {
  watch(
    initialSeconds,
    (seconds) => {
      startCountdown(seconds);
    },
    { immediate: true },
  );
});

onBeforeUnmount(() => {
  stopTimer();
});

const handleRetryClick = () => {
  if (remainingSeconds.value > 0 || props.retrying) return;
  stopTimer();
  emit('retry');
};
</script>

<template>
  <section
    class="rate-limit-state"
    :class="{ 'rate-limit-state--fullscreen': fullscreen }"
    role="alert"
    aria-live="polite"
  >
    <div class="rate-limit-card">
      <div class="rate-limit-icon-wrap" aria-hidden="true">
        <VIcon
          :icon="isGlobalScope ? 'mdi:traffic-light-outline' : 'mdi:timer-sand'"
          size="36"
          color="pink-darken-2"
        />
      </div>

      <h2 class="rate-limit-title">{{ heading }}</h2>
      <p class="rate-limit-subtitle">{{ subtitle }}</p>

      <div class="rate-limit-countdown" data-testid="rate-limit-countdown">
        <VIcon icon="mdi:clock-outline" size="18" class="mr-1" />
        <span v-if="remainingSeconds > 0">
          冷却倒计时 <strong>{{ remainingSeconds }}</strong> 秒后自动重试
        </span>
        <span v-else>冷却已结束，正在为您重新加载…</span>
      </div>

      <div class="rate-limit-actions">
        <VBtn
          color="pink-accent-2"
          rounded="pill"
          elevation="0"
          :disabled="remainingSeconds > 0"
          :loading="retrying"
          @click="handleRetryClick"
        >
          {{ remainingSeconds > 0 ? `请稍候 (${remainingSeconds}s)` : '立即重试' }}
        </VBtn>
        <VBtn
          v-if="!hideHome"
          variant="text"
          rounded="pill"
          class="rate-limit-home"
          @click="emit('home')"
        >
          {{ homeLabel }}
        </VBtn>
      </div>
    </div>
  </section>
</template>

<style scoped>
.rate-limit-state {
  background: linear-gradient(135deg, #fff0f6 0%, #ffdeeb 100%);
  background-image: radial-gradient(#ff85b322 1px, transparent 0);
  background-size: 24px 24px;
  min-height: 0;
  padding: 32px 20px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.rate-limit-state--fullscreen {
  min-height: 100vh;
  min-height: 100dvh;
}

.rate-limit-card {
  width: 100%;
  max-width: 520px;
  padding: 36px 28px;
  border-radius: 24px;
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid rgba(240, 98, 146, 0.2);
  box-shadow: 0 18px 40px -24px rgba(173, 20, 87, 0.25);
  text-align: center;
}

.rate-limit-icon-wrap {
  width: 72px;
  height: 72px;
  margin: 0 auto 20px;
  border-radius: 999px;
  background: #fff0f6;
  display: flex;
  align-items: center;
  justify-content: center;
}

.rate-limit-title {
  font-size: 1.35rem;
  font-weight: 800;
  color: #ad1457;
  line-height: 1.45;
  margin: 0;
}

.rate-limit-subtitle {
  margin: 12px auto 0;
  max-width: 400px;
  font-size: 0.95rem;
  line-height: 1.65;
  color: #6b4657;
}

.rate-limit-countdown {
  margin: 22px auto 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 8px 16px;
  border-radius: 999px;
  background: #fff0f6;
  color: #ad1457;
  font-size: 0.9rem;
  font-variant-numeric: tabular-nums;
}

.rate-limit-actions {
  margin-top: 24px;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
}

.rate-limit-home {
  color: #ad1457;
}

@media (max-width: 600px) {
  .rate-limit-card {
    padding: 28px 20px;
    border-radius: 20px;
  }

  .rate-limit-title {
    font-size: 1.2rem;
  }
}
</style>

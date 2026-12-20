import type { TipIcon } from '#shared/constants/tip-icons';

export type TipTone = 'success' | 'info' | 'warning' | 'error';

export interface TipOptions {
  timeout?: number;
  icon?: TipIcon;
}

const DEFAULT_TIP_TONE: TipTone = 'info';
const DEFAULT_TIP_TIMEOUT_MS = 3000;

export const useTipStore = defineStore('tip', () => {
  const isVisible = ref(false);
  const message = ref('');
  const tone = ref<TipTone>(DEFAULT_TIP_TONE);
  const timeout = ref(DEFAULT_TIP_TIMEOUT_MS);
  const icon = ref<TipIcon | undefined>(undefined);

  const show = (msg: string, nextTone: TipTone, options: TipOptions = {}) => {
    if (import.meta.client) {
      message.value = msg;
      tone.value = nextTone;
      timeout.value =
        options.timeout !== undefined && options.timeout !== 0
          ? options.timeout
          : DEFAULT_TIP_TIMEOUT_MS;
      icon.value = options.icon;
      isVisible.value = true;
    }
  };

  const hide = () => {
    isVisible.value = false;
  };

  return { isVisible, message, tone, timeout, icon, show, hide };
});

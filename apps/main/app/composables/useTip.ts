import { getActivePinia, piniaSymbol } from 'pinia';
import type { Pinia } from 'pinia';

import type { TipOptions, TipTone } from '~/stores/tips';

export const useTip = () => {
  const injectedPinia = getCurrentInstance() ? inject<Pinia | null>(piniaSymbol, null) : null;
  const resolveStore = () => {
    const pinia = injectedPinia ?? getActivePinia();
    return pinia ? useTipStore(pinia) : null;
  };

  const createNotifier = (tone: TipTone) => (msg: string, options?: TipOptions) => {
    resolveStore()?.show(msg, tone, options);
  };

  return {
    success: createNotifier('success'),
    info: createNotifier('info'),
    warning: createNotifier('warning'),
    error: createNotifier('error'),
    hide: () => {
      resolveStore()?.hide();
    },
  };
};

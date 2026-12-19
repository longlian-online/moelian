import { getActivePinia, piniaSymbol } from 'pinia';
import type { Pinia } from 'pinia';

import type { TipOptions } from '~/stores/tips';

export const useTip = () => {
  const injectedPinia = getCurrentInstance() ? inject<Pinia | null>(piniaSymbol, null) : null;
  const resolveStore = () => {
    const pinia = injectedPinia ?? getActivePinia();
    return pinia ? useTipStore(pinia) : null;
  };

  return (msg: string, options?: TipOptions) => {
    resolveStore()?.show(msg, options);
  };
};

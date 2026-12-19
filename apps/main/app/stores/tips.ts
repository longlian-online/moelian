import type { Anchor } from 'vuetify';

export interface TipOptions {
  color?: string;
  timeout?: number;
  location?: Anchor;
  icon?: string;
}

export const useTipStore = defineStore('tip', () => {
  const isVisible = ref(false);
  const message = ref('');
  const color = ref('success');
  const timeout = ref(3000);
  const location = ref<Anchor>('top');
  const icon = ref('');

  const show = (msg: string, options: TipOptions = {}) => {
    if (import.meta.client) {
      message.value = msg;
      color.value = options.color && options.color.length > 0 ? options.color : 'success';
      timeout.value =
        options.timeout !== undefined && options.timeout !== 0 ? options.timeout : 3000;
      location.value = options.location ?? 'top';
      icon.value = options.icon && options.icon.length > 0 ? options.icon : 'mdi:check';
      isVisible.value = true;
    }
  };

  const hide = () => {
    isVisible.value = false;
  };

  return { isVisible, message, color, timeout, location, icon, show, hide };
});

import type { Anchor } from 'vuetify';

import { VUETIFY_ICON_ALIASES } from '#shared/constants/vuetify-icons';

export interface TipOptions {
  color?: string;
  timeout?: number;
  location?: Anchor;
  icon?: string;
}

const DEFAULT_TIP_ICONS = {
  success: VUETIFY_ICON_ALIASES.success,
  info: VUETIFY_ICON_ALIASES.info,
  warning: VUETIFY_ICON_ALIASES.warning,
  error: VUETIFY_ICON_ALIASES.error,
} as const;

type TipSemanticColor = keyof typeof DEFAULT_TIP_ICONS;

const isTipSemanticColor = (value: string): value is TipSemanticColor =>
  Object.hasOwn(DEFAULT_TIP_ICONS, value);

const resolveDefaultTipIcon = (tipColor: string): string =>
  isTipSemanticColor(tipColor) ? DEFAULT_TIP_ICONS[tipColor] : VUETIFY_ICON_ALIASES.info;

export const useTipStore = defineStore('tip', () => {
  const isVisible = ref(false);
  const message = ref('');
  const color = ref('success');
  const timeout = ref(3000);
  const location = ref<Anchor>('top');
  const icon = ref('');

  const show = (msg: string, options: TipOptions = {}) => {
    if (import.meta.client) {
      const resolvedColor = options.color && options.color.length > 0 ? options.color : 'success';
      message.value = msg;
      color.value = resolvedColor;
      timeout.value =
        options.timeout !== undefined && options.timeout !== 0 ? options.timeout : 3000;
      location.value = options.location ?? 'top';
      icon.value =
        options.icon && options.icon.length > 0
          ? options.icon
          : resolveDefaultTipIcon(resolvedColor);
      isVisible.value = true;
    }
  };

  const hide = () => {
    isVisible.value = false;
  };

  return { isVisible, message, color, timeout, location, icon, show, hide };
});

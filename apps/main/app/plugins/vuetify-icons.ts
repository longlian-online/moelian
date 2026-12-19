import { defineComponent, h } from 'vue';
import type { PropType } from 'vue';
import type { IconProps, IconSet } from 'vuetify';

import { Icon } from '#components';
import { normalizeIconifyName, VUETIFY_ICON_ALIASES } from '#shared/constants/vuetify-icons';

const IconifyVuetifyIcon = defineComponent({
  name: 'IconifyVuetifyIcon',
  props: {
    tag: {
      type: [String, Object, Function] as PropType<IconProps['tag']>,
      required: true,
    },
    icon: {
      type: [String, Function, Object, Array] as PropType<IconProps['icon']>,
      default: undefined,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
  },
  setup(props, { slots }) {
    return () => {
      const iconName = typeof props.icon === 'string' ? normalizeIconifyName(props.icon) : '';
      return h(
        props.tag,
        null,
        iconName
          ? [h(Icon, { name: iconName, mode: 'svg', class: 'v-icon__svg' })]
          : slots.default?.(),
      );
    };
  },
});

const iconifyIconSet: IconSet = {
  component: IconifyVuetifyIcon,
};

export default defineNuxtPlugin({
  name: 'moelian:vuetify-icons',
  enforce: 'pre',
  setup(nuxtApp) {
    nuxtApp.hook('vuetify:configuration', ({ vuetifyOptions }) => {
      vuetifyOptions.icons = {
        defaultSet: 'iconify',
        aliases: VUETIFY_ICON_ALIASES,
        sets: {
          iconify: iconifyIconSet,
        },
      };
    });
  },
});

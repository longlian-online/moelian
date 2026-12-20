import { createMoelianScrollLockStrategy } from '~/lib/scroll-lock';

const readComponentDefaults = (
  defaults: Record<string, Record<string, unknown> | undefined> | undefined,
  key: string,
): Record<string, unknown> => {
  const current = defaults?.[key];
  return current ?? {};
};

export default defineNuxtPlugin({
  name: 'moelian:vuetify-scroll-lock',
  enforce: 'pre',
  setup(nuxtApp) {
    const scrollLockStrategy = createMoelianScrollLockStrategy();
    nuxtApp.hook('vuetify:configuration', ({ vuetifyOptions }) => {
      const currentDefaults = vuetifyOptions.defaults;
      vuetifyOptions.defaults = {
        ...currentDefaults,
        VOverlay: {
          ...readComponentDefaults(currentDefaults, 'VOverlay'),
          scrollStrategy: scrollLockStrategy,
        },
        VDialog: {
          ...readComponentDefaults(currentDefaults, 'VDialog'),
          scrollStrategy: scrollLockStrategy,
        },
        VBottomSheet: {
          ...readComponentDefaults(currentDefaults, 'VBottomSheet'),
          scrollStrategy: scrollLockStrategy,
        },
      };
    });
  },
});

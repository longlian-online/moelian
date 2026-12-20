import { applyMoelianScrollLockDefaults, createMoelianScrollLockStrategy } from '~/lib/scroll-lock';

export default defineNuxtPlugin({
  name: 'moelian:vuetify-scroll-lock',
  enforce: 'pre',
  setup(nuxtApp) {
    const scrollLockStrategy = createMoelianScrollLockStrategy();
    nuxtApp.hook('vuetify:configuration', ({ vuetifyOptions }) => {
      applyMoelianScrollLockDefaults(vuetifyOptions, scrollLockStrategy);
    });
  },
});

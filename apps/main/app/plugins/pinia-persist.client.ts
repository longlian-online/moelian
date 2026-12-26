import { onAfterHydration } from '~/lib/hydration';
import { createPiniaPersistPlugin } from '~/lib/pinia-persist';

export default defineNuxtPlugin({
  name: 'moelian:pinia-persist',
  dependsOn: ['pinia'],
  setup(nuxtApp) {
    const stopCallbacks: Array<() => void> = [];

    nuxtApp.$pinia.use(
      createPiniaPersistPlugin({
        scheduleHydrate: (callback) => {
          const stop = onAfterHydration(nuxtApp, callback);
          stopCallbacks.push(stop);
          return stop;
        },
      }),
    );

    if (import.meta.hot) {
      import.meta.hot.dispose(() => {
        for (const stop of stopCallbacks) {
          stop();
        }
      });
    }
  },
});

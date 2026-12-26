import { onAfterHydration } from '~/lib/hydration';

export default defineNuxtPlugin((nuxtApp) => {
  const stop = onAfterHydration(nuxtApp, () => {
    const unbindViewport = bindDeviceViewport();
    syncSafariBook3dWorkaround();
    return unbindViewport;
  });

  if (import.meta.hot) {
    import.meta.hot.dispose(stop);
  }
});

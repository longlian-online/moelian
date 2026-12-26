import { onAfterHydration } from '~/lib/hydration';
import {
  createVersionChecker,
  NAVIGATION_CHECK_COOLDOWN_MS,
  shouldReloadForNavigation,
  VERSION_RELOAD_TTL_MS,
  VISIBILITY_CHECK_COOLDOWN_MS,
} from '~/lib/version-check';

export default defineNuxtPlugin((nuxtApp) => {
  if (import.meta.dev || import.meta.test) return;

  const config = useRuntimeConfig();
  const router = useRouter();
  let detachCheckListeners: (() => void) | undefined;

  const checker = createVersionChecker({
    currentBuildId: config.app.buildId,
    isOnline: () => navigator.onLine,
    onUpdateDetected: () => {
      detachCheckListeners?.();
      detachCheckListeners = undefined;
    },
  });

  const removeBeforeResolve = router.beforeResolve((to, from) => {
    if (!checker.hasUpdate() || !shouldReloadForNavigation(to.path, from.path)) {
      return;
    }
    reloadNuxtApp({
      path: to.fullPath,
      ttl: VERSION_RELOAD_TTL_MS,
    });
  });

  const onVisibilityChange = () => {
    if (document.visibilityState !== 'visible') return;
    void checker.check(VISIBILITY_CHECK_COOLDOWN_MS);
  };

  const stopHydrationListeners = onAfterHydration(nuxtApp, () => {
    document.addEventListener('visibilitychange', onVisibilityChange);
    const removeAfterEach = router.afterEach((to, from) => {
      if (!shouldReloadForNavigation(to.path, from.path)) return;
      void checker.check(NAVIGATION_CHECK_COOLDOWN_MS);
    });

    const cleanup = () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      removeAfterEach();
    };
    detachCheckListeners = cleanup;

    return () => {
      cleanup();
      detachCheckListeners = undefined;
    };
  });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      removeBeforeResolve();
      stopHydrationListeners();
    });
  }
});

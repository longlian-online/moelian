import { onAfterHydration } from '~/lib/hydration';

const VISIBILITY_RESYNC_COOLDOWN_MS = 30_000;

export default defineNuxtPlugin((nuxtApp) => {
  const authStore = useUserAuthStore();
  const shelfStore = useUserShelfStore();
  let lastSyncedAt: number | null = null;

  const stopUserWatch = watch(
    () => authStore.user?.id ?? null,
    (nextId, prevId) => {
      if (prevId !== null && nextId !== prevId) {
        shelfStore.resetState();
      }
    },
  );

  const syncSession = (silent: boolean) => {
    lastSyncedAt = performance.now();
    void nuxtApp.runWithContext(() => authStore.refresh({ silent }));
  };

  const stopHydrationListeners = onAfterHydration(nuxtApp, () => {
    syncSession(false);

    const unsubscribeChannel = authStore.subscribeAuthChange(() => {
      syncSession(true);
    });

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (lastSyncedAt !== null && performance.now() - lastSyncedAt < VISIBILITY_RESYNC_COOLDOWN_MS)
        return;
      syncSession(true);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      unsubscribeChannel();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      stopUserWatch();
      stopHydrationListeners();
    });
  }
});

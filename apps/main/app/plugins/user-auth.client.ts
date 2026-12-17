const VISIBILITY_RESYNC_COOLDOWN_MS = 30_000;

export default defineNuxtPlugin((nuxtApp) => {
  const authStore = useUserAuthStore();
  const shelfStore = useUserShelfStore();
  let started = false;
  let lastSyncedAt = 0;
  let stopListeners: (() => void) | undefined;

  const stopUserWatch = watch(
    () => authStore.user?.id ?? null,
    (nextId, prevId) => {
      if (prevId !== null && nextId !== prevId) {
        shelfStore.resetState();
      }
      if (nextId !== null) {
        useReadingProgress().clearUserProgress(nextId);
        void shelfStore.mergeLocalProgressIfNeeded();
      } else if (prevId !== null) {
        useReadingProgress().clearUserProgress();
      }
    },
  );

  const syncSession = (silent: boolean) => {
    lastSyncedAt = Date.now();
    void nuxtApp.runWithContext(() => authStore.refresh({ silent }));
  };

  const start = () => {
    if (started) return;
    started = true;
    syncSession(false);

    const unsubscribeChannel = authStore.subscribeAuthChange(() => {
      syncSession(true);
    });

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastSyncedAt < VISIBILITY_RESYNC_COOLDOWN_MS) return;
      syncSession(true);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    stopListeners = () => {
      unsubscribeChannel();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  };

  // 等首屏水合彻底完成后再拉取会话，避免 SSR 游客态与客户端登录态产生水合冲突。
  nuxtApp.hooks.hookOnce('app:suspense:resolve', start);
  nuxtApp.hooks.hookOnce('app:mounted', () => {
    if (!nuxtApp.isHydrating) start();
  });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      stopUserWatch();
      stopListeners?.();
    });
  }
});

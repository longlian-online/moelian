import { subscribeUserAuthChange } from '~/utils/userAccess';

const VISIBILITY_RESYNC_COOLDOWN_MS = 30_000;

export default defineNuxtPlugin((nuxtApp) => {
  let started = false;
  let lastSyncedAt = 0;

  const syncSession = (silent: boolean) => {
    lastSyncedAt = Date.now();
    void nuxtApp.runWithContext(() => useUserAuth().refresh({ silent }));
  };

  const start = () => {
    if (started) return;
    started = true;
    syncSession(false);

    subscribeUserAuthChange(nuxtApp, () => {
      syncSession(true);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastSyncedAt < VISIBILITY_RESYNC_COOLDOWN_MS) return;
      syncSession(true);
    });
  };

  // 等首屏水合彻底完成后再拉取会话，避免 SSR 游客态与客户端登录态产生水合冲突。
  nuxtApp.hooks.hookOnce('app:suspense:resolve', start);
  nuxtApp.hooks.hookOnce('app:mounted', () => {
    if (!nuxtApp.isHydrating) start();
  });
});

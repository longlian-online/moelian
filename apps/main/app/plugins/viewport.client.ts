export default defineNuxtPlugin((nuxtApp) => {
  let bound = false;
  const start = () => {
    if (bound) return;
    bound = true;
    void nuxtApp.runWithContext(() => {
      bindDeviceViewport();
      syncSafariBook3dWorkaround();
    });
  };

  if (!nuxtApp.payload.serverRendered) {
    start();
    return;
  }

  // 必须等 Suspense 异步页面水合结束（isHydrating === false）后再接管 matchMedia，
  // 不可在 app:mounted 时提前翻转 state，否则异步 setup 页面会触发水合冲突。
  nuxtApp.hooks.hookOnce('app:suspense:resolve', start);
  nuxtApp.hooks.hookOnce('app:mounted', () => {
    if (!nuxtApp.isHydrating) start();
  });
});

export default defineNuxtPlugin((nuxtApp) => {
  let synced = false;
  const start = () => {
    if (synced) return;
    synced = true;
    void nuxtApp.runWithContext(() => {
      syncSiteThemeFromCookie();
      syncReaderThemeFromCookie();
      useSettingsStore().syncFromCookies();
    });
  };

  if (!nuxtApp.payload.serverRendered) {
    start();
    return;
  }

  // 等 SSR 水合彻底完成后再读取访客 Cookie 偏好，避免与无状态公共 HTML 冲突。
  nuxtApp.hooks.hookOnce('app:suspense:resolve', start);
  nuxtApp.hooks.hookOnce('app:mounted', () => {
    if (!nuxtApp.isHydrating) start();
  });
});

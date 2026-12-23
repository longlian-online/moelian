import type { NuxtApp } from '#app';

export const onAfterHydration = (
  nuxtApp: NuxtApp,
  callback: () => (() => void) | void,
): (() => void) => {
  let started = false;
  let cleanup: (() => void) | undefined;

  const start = () => {
    if (started) return;
    started = true;
    void nuxtApp.runWithContext(() => {
      cleanup = callback() ?? undefined;
    });
  };

  if (!nuxtApp.payload.serverRendered || !nuxtApp.isHydrating) {
    start();
  } else {
    // 等 SSR 异步页面水合彻底结束（isHydrating === false）后再接管客户端状态，避免水合冲突。
    nuxtApp.hooks.hookOnce('app:suspense:resolve', start);
    nuxtApp.hooks.hookOnce('app:mounted', () => {
      if (!nuxtApp.isHydrating) start();
    });
  }

  return () => {
    cleanup?.();
    cleanup = undefined;
  };
};

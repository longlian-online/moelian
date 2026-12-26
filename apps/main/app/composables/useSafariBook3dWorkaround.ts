const SAFARI_BOOK3D_STATE_KEY = 'safari-book3d-workaround';

const shouldEnableSafariBook3dWorkaround = (userAgent: string): boolean => {
  const version = detectSafariVersion(userAgent);
  // HACK: Safari 27.0–27.2 为临时覆盖范围，不代表更高版本已确认修复。
  return isSafariMobile(userAgent) && version?.major === 27 && version.minor <= 2;
};

const detectInitialSafariWorkaround = (): boolean => {
  if (!import.meta.client) return false;
  const nuxtApp = tryUseNuxtApp();
  if (nuxtApp?.payload.serverRendered) return false;
  return typeof navigator === 'undefined'
    ? false
    : shouldEnableSafariBook3dWorkaround(navigator.userAgent);
};

export const syncSafariBook3dWorkaround = (): void => {
  if (!import.meta.client || typeof navigator === 'undefined') return;
  const enabled = useState<boolean>(SAFARI_BOOK3D_STATE_KEY, () => false);
  enabled.value = shouldEnableSafariBook3dWorkaround(navigator.userAgent);
};

export const useSafariBook3dWorkaround = () => {
  const enabled = useState<boolean>(SAFARI_BOOK3D_STATE_KEY, detectInitialSafariWorkaround);
  return readonly(enabled);
};

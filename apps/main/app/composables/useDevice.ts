const MOBILE_STATE_KEY = 'moelian:device:is-mobile';
export const MOBILE_VIEWPORT_MEDIA_QUERY = '(max-width: 760px)';

const detectInitialMobile = (): boolean => {
  if (!import.meta.client) return false;
  const nuxtApp = tryUseNuxtApp();
  if (nuxtApp?.payload.serverRendered) return false;
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(MOBILE_VIEWPORT_MEDIA_QUERY).matches
    : false;
};

export const bindDeviceViewport = (): (() => void) => {
  const state = useState<boolean>(MOBILE_STATE_KEY, detectInitialMobile);
  if (!import.meta.client || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const media = window.matchMedia(MOBILE_VIEWPORT_MEDIA_QUERY);
  const sync = () => {
    state.value = media.matches;
  };
  sync();
  media.addEventListener('change', sync);
  return () => media.removeEventListener('change', sync);
};

export const useDevice = (): { isMobile: Readonly<Ref<boolean>> } => {
  const state = useState<boolean>(MOBILE_STATE_KEY, detectInitialMobile);
  return {
    isMobile: readonly(state),
  };
};

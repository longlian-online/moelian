const MOBILE_UA_REGEX = /mobile|android|iphone|ipad/i;
const MOBILE_STATE_KEY = 'moelian:device:is-mobile';
export const MOBILE_VIEWPORT_MEDIA_QUERY = '(max-width: 760px)';

export const isMobileUserAgent = (userAgent: string): boolean => MOBILE_UA_REGEX.test(userAgent);

const detectInitialMobile = (): boolean => {
  if (import.meta.server) {
    const headers = useRequestHeaders(['user-agent']);
    return isMobileUserAgent(headers['user-agent'] ?? '');
  }
  if (import.meta.client) {
    return isMobileUserAgent(navigator.userAgent);
  }
  return false;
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

export const useDevice = (): { readonly isMobile: Readonly<Ref<boolean>> } => {
  const state = useState<boolean>(MOBILE_STATE_KEY, detectInitialMobile);
  return {
    isMobile: readonly(state),
  };
};

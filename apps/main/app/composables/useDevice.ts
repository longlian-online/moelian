const MOBILE_UA_REGEX = /mobile|android|iphone|ipad/i;

export const useDevice = () => {
  let isMobile = false;

  if (import.meta.server) {
    const headers = useRequestHeaders(['user-agent']);
    const ua = headers['user-agent'] ?? '';
    isMobile = MOBILE_UA_REGEX.test(ua);
  } else if (import.meta.client) {
    isMobile = MOBILE_UA_REGEX.test(navigator.userAgent);
  }

  return {
    isMobile,
  };
};

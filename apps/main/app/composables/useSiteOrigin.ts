const TRAILING_SLASH_REGEX = /\/$/;

export const useSiteOrigin = () => {
  const config = useRuntimeConfig();
  const requestUrl = useRequestURL();

  return computed(() => {
    const configuredUrl = config.public.siteUrl.trim();
    return (configuredUrl || requestUrl.origin).replace(TRAILING_SLASH_REGEX, '');
  });
};

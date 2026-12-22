import { resolveSiteOrigin } from '#shared/utils/site-origin';

export const useSiteOrigin = () => {
  const config = useRuntimeConfig();
  const requestUrl = useRequestURL();

  return computed(() => resolveSiteOrigin(config.public.siteUrl, requestUrl.origin));
};

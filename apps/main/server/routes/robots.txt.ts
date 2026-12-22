import { resolveSiteOrigin } from '#shared/utils/site-origin';

const DISALLOWED_ROUTES = ['/search', '/shelf', '/setting'] as const;
const DISALLOWED_QUERY_PARAMS = ['key', 'tags', 'type', 'tab'] as const;
const DISALLOWED_PATHS = [
  ...DISALLOWED_ROUTES,
  ...(['?', '&'] as const).flatMap((separator) =>
    DISALLOWED_QUERY_PARAMS.map((param) => `/*${separator}${param}=`),
  ),
] as const;

export const buildRobotsTxt = (origin: string): string => {
  const normalizedOrigin = resolveSiteOrigin(origin, '');
  return [
    'User-agent: *',
    'Allow: /',
    ...DISALLOWED_PATHS.map((path) => `Disallow: ${path}`),
    `Sitemap: ${normalizedOrigin}/sitemap.xml`,
    '',
  ].join('\n');
};

export default defineEventHandler((event) => {
  const config = useRuntimeConfig(event);
  const origin = resolveSiteOrigin(config.public.siteUrl, getRequestURL(event).origin);

  setResponseHeader(event, 'content-type', 'text/plain; charset=utf-8');

  return buildRobotsTxt(origin);
});

import { ROBOTS_DISALLOWED_PATHS } from '#shared/seo/indexability';
import { resolveSiteOrigin } from '#shared/utils/site-origin';

export const buildRobotsTxt = (origin: string): string => {
  const normalizedOrigin = resolveSiteOrigin(origin, '');
  return [
    'User-agent: *',
    'Allow: /',
    ...ROBOTS_DISALLOWED_PATHS.map((path) => `Disallow: ${path}`),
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

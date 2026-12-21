const TRAILING_SLASH_RE = /\/$/;

const DISALLOWED_PATHS = [
  '/search',
  '/shelf',
  '/setting',
  '/*?key=',
  '/*?tags=',
  '/*?type=',
  '/*?tab=',
  '/*&key=',
  '/*&tags=',
  '/*&type=',
  '/*&tab=',
] as const;

export const buildRobotsTxt = (origin: string): string => {
  const normalizedOrigin = origin.replace(TRAILING_SLASH_RE, '');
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
  const configuredUrl = config.public.siteUrl.trim();
  const origin = configuredUrl || getRequestURL(event).origin;

  setResponseHeader(event, 'content-type', 'text/plain; charset=utf-8');
  setResponseHeader(event, 'cache-control', 'public, max-age=3600');

  return buildRobotsTxt(origin);
});

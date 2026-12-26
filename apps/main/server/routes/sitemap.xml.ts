import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';

import { resolveApiBaseUrl, resolveApiEndpoint } from '#shared/utils/api-endpoint';
import { resolveSiteOrigin } from '#shared/utils/site-origin';
import { ContentType } from '@moelian/contracts/common';
import { publicSitemapContract } from '@moelian/contracts/public';
import type { PublicSitemapOutput } from '@moelian/contracts/public';

const XML_ENTITY_MAP: Record<string, string> = {
  '<': '&lt;',
  '>': '&gt;',
  '&': '&amp;',
  "'": '&apos;',
  '"': '&quot;',
};

const createSitemapApiClient = (
  rawBaseUrl: string,
): ContractRouterClient<typeof publicSitemapContract> => {
  const endpoint = resolveApiEndpoint(rawBaseUrl);

  return createORPCClient(
    new OpenAPILink(publicSitemapContract, {
      ...(endpoint.origin !== undefined ? { origin: endpoint.origin } : {}),
      url: endpoint.url,
      fetch: (requestUrl, init) => globalThis.fetch(requestUrl, { ...init, credentials: 'omit' }),
    }),
  );
};

export const escapeXml = (value: string): string =>
  value.replace(/[<>&'"]/g, (character) => XML_ENTITY_MAP[character] ?? character);

export const buildSitemapXml = (origin: string, data: PublicSitemapOutput): string => {
  const normalizedOrigin = resolveSiteOrigin(origin, '');
  const staticRoutes = ['/manga', '/novel', '/classify'];
  const entries: Array<{ path: string; lastmod?: string }> = [
    ...staticRoutes.map((path) => ({ path })),
    ...data.works.map((work) => ({
      path: `/${work.contentType === ContentType.Manga ? 'manga' : 'novel'}/${work.id}`,
      lastmod: work.updatedAt,
    })),
    ...data.tags.map((tag) => ({
      path: `/classify/${tag.id}`,
      lastmod: tag.updatedAt,
    })),
  ];

  const urls = entries
    .map(({ path, lastmod }) => {
      const lastmodElement = lastmod ? `<lastmod>${escapeXml(lastmod)}</lastmod>` : '';
      return `<url><loc>${escapeXml(`${normalizedOrigin}${path}`)}</loc>${lastmodElement}</url>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
};

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event);
  const origin = resolveSiteOrigin(config.public.siteUrl, getRequestURL(event).origin);
  const apiBaseUrl = resolveApiBaseUrl(config, true);

  let sitemapData: PublicSitemapOutput;
  try {
    sitemapData = await createSitemapApiClient(apiBaseUrl).get();
  } catch {
    setResponseStatus(event, 503, 'Service Unavailable');
    setResponseHeader(event, 'content-type', 'text/plain; charset=utf-8');
    setResponseHeader(event, 'cache-control', 'no-store');
    return 'Service Unavailable';
  }

  setResponseHeader(event, 'content-type', 'application/xml; charset=utf-8');

  return buildSitemapXml(origin, sitemapData);
});

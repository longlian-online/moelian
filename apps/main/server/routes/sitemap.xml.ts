import { createORPCClient } from '@orpc/client';
import type { StandardUrl } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';

import { ContentType } from '@moelian/contracts/common';
import { publicSitemapContract } from '@moelian/contracts/public';
import type { PublicSitemapOutput } from '@moelian/contracts/public';

const DEFAULT_API_BASE_URL = 'http://localhost:3001';
const ABSOLUTE_HTTP_URL_RE = /^https?:\/\//i;
const LEADING_SLASH_RE = /^\/+/;
const TRAILING_SLASH_RE = /\/+$/;
const XML_ENTITY_MAP: Record<string, string> = {
  '<': '&lt;',
  '>': '&gt;',
  '&': '&amp;',
  "'": '&apos;',
  '"': '&quot;',
};

const normalizePath = (rawPath: string): StandardUrl => {
  const trimmed = rawPath.replace(LEADING_SLASH_RE, '').replace(TRAILING_SLASH_RE, '');
  return trimmed.length === 0 ? '/' : `/${trimmed}`;
};

const createSitemapApiClient = (
  rawBaseUrl: string,
): ContractRouterClient<typeof publicSitemapContract> => {
  const target = rawBaseUrl.trim() || DEFAULT_API_BASE_URL;
  const endpoint: { readonly origin?: string; readonly url: StandardUrl } =
    ABSOLUTE_HTTP_URL_RE.test(target)
      ? (() => {
          const parsed = new URL(target);
          return { origin: parsed.origin, url: normalizePath(parsed.pathname) };
        })()
      : { url: normalizePath(target) };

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
  const normalizedOrigin = origin.trim().replace(TRAILING_SLASH_RE, '');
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
  const configuredUrl = config.public.siteUrl.trim();
  const origin = (configuredUrl || getRequestURL(event).origin).replace(TRAILING_SLASH_RE, '');
  const apiBaseUrl = config.apiInternalBaseUrl.trim() || config.public.apiBaseUrl.trim();
  const sitemapData = await createSitemapApiClient(apiBaseUrl).get();

  setResponseHeader(event, 'content-type', 'application/xml; charset=utf-8');
  setResponseHeader(event, 'cache-control', 'public, max-age=3600');

  return buildSitemapXml(origin, sitemapData);
});

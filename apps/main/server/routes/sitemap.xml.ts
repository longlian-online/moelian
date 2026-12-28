import { resolveApiBaseUrl } from '#shared/utils/api-endpoint';
import { resolveSiteOrigin } from '#shared/utils/site-origin';
import { ContentType } from '@moelian/contracts/common';
import type { PublicSitemapOutput } from '@moelian/contracts/public';

import { createServerPublicApiClient } from '../utils/public-api-client';
import { escapeXml } from '../utils/xml';

export { escapeXml };

interface SitemapUrlEntry {
  path: string;
  lastmod?: string;
  imageLoc?: string;
}

const normalizeAbsoluteHttpUrl = (rawUrl: string | null | undefined): string | undefined => {
  const trimmed = rawUrl?.trim() ?? '';
  if (trimmed.length === 0) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
};

export const buildSitemapXml = (origin: string, data: PublicSitemapOutput): string => {
  const normalizedOrigin = resolveSiteOrigin(origin, '');

  const entries: Array<SitemapUrlEntry> = [
    { path: '/manga' },
    { path: '/novel' },
    { path: '/submissions' },
    { path: '/classify' },
    ...data.works.map((work): SitemapUrlEntry => {
      const coverLoc = normalizeAbsoluteHttpUrl(work.coverUrl);
      return {
        path: `/${work.contentType === ContentType.Manga ? 'manga' : 'novel'}/${work.id}`,
        lastmod: work.updatedAt,
        ...(coverLoc ? { imageLoc: coverLoc } : {}),
      };
    }),
    ...data.tags.map((tag) => ({
      path: `/classify/${tag.id}`,
    })),
  ];

  const urls = entries
    .map(({ path, lastmod, imageLoc }) => {
      const lastmodElement = lastmod ? `<lastmod>${escapeXml(lastmod)}</lastmod>` : '';
      const imageElement = imageLoc
        ? `<image:image><image:loc>${escapeXml(imageLoc)}</image:loc></image:image>`
        : '';
      return `<url><loc>${escapeXml(`${normalizedOrigin}${path}`)}</loc>${lastmodElement}${imageElement}</url>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${urls}</urlset>`;
};

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event);
  const origin = resolveSiteOrigin(config.public.siteUrl, getRequestURL(event).origin);
  const apiBaseUrl = resolveApiBaseUrl(config, true);

  let sitemapData: PublicSitemapOutput;
  try {
    sitemapData = await createServerPublicApiClient(apiBaseUrl).sitemap.get();
  } catch {
    setResponseStatus(event, 503, 'Service Unavailable');
    setResponseHeader(event, 'content-type', 'text/plain; charset=utf-8');
    setResponseHeader(event, 'cache-control', 'no-store');
    return 'Service Unavailable';
  }

  setResponseHeader(event, 'content-type', 'application/xml; charset=utf-8');

  return buildSitemapXml(origin, sitemapData);
});

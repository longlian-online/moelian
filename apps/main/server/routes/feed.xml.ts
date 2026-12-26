import { generateRssFeed } from 'feedsmith';
import type { RssFeed } from 'feedsmith';

import { buildCanonicalUrl } from '#shared/seo/indexability';
import { OG_IMAGE_DIMENSIONS, siteMeta } from '#shared/seo/site-meta';
import { buildWorkSeoDescription, extractSeoGenreTags } from '#shared/seo/work-metadata';
import { resolveApiBaseUrl } from '#shared/utils/api-endpoint';
import { resolveSiteOrigin } from '#shared/utils/site-origin';
import { ContentType } from '@moelian/contracts/common';
import type { PublicWorkSummary } from '@moelian/contracts/public';

import { createServerPublicApiClient } from '../utils/public-api-client';
import { stripInvalidXmlChars } from '../utils/xml';

const RSS_FEED_ITEM_LIMIT = 20;

const parseOptionalDate = (raw: string | null | undefined): Date | undefined => {
  if (!raw) return undefined;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms) : undefined;
};

const resolveWorkPubDate = (work: PublicWorkSummary): Date | undefined =>
  parseOptionalDate(work.lastChapterPublishedAt) ??
  parseOptionalDate(work.updatedAt) ??
  parseOptionalDate(work.publishedAt);

const buildWorkFeedItem = (origin: string, work: PublicWorkSummary): RssFeed.Item<Date, true> => {
  const workPath = `/${work.contentType === ContentType.Manga ? 'manga' : 'novel'}/${work.id}`;
  const workUrl = buildCanonicalUrl(origin, workPath);
  // RSS 配图固定走本站 OG 卡片解析路径，避免第三方阅读器拉取 CDN 封面触发 Referer 403。
  const ogCardUrl = `${origin}/_og/r${workPath}.png`;
  const title = stripInvalidXmlChars(work.title).trim() || '未命名作品';
  const author = stripInvalidXmlChars(work.author).trim();
  const description = stripInvalidXmlChars(buildWorkSeoDescription(work, 200));
  const categories = extractSeoGenreTags(work.tags)
    .map((name) => stripInvalidXmlChars(name).trim())
    .filter((name) => name.length > 0)
    .map((name) => ({ name }));
  const pubDate = resolveWorkPubDate(work);

  return {
    title,
    link: workUrl,
    guid: {
      value: workUrl,
      isPermaLink: true,
    },
    ...(description.length > 0 ? { description } : {}),
    ...(author.length > 0 ? { dc: { creators: [author] } } : {}),
    ...(categories.length > 0 ? { categories } : {}),
    ...(pubDate ? { pubDate } : {}),
    media: {
      contents: [
        {
          url: ogCardUrl,
          type: 'image/png',
          medium: 'image',
          width: OG_IMAGE_DIMENSIONS.width,
          height: OG_IMAGE_DIMENSIONS.height,
        },
      ],
      thumbnails: [
        {
          url: ogCardUrl,
          width: OG_IMAGE_DIMENSIONS.width,
          height: OG_IMAGE_DIMENSIONS.height,
        },
      ],
    },
  };
};

export const buildRssFeedXml = (
  origin: string,
  works: ReadonlyArray<PublicWorkSummary>,
): string => {
  const normalizedOrigin = resolveSiteOrigin(origin, '');
  const items = works.map((work) => buildWorkFeedItem(normalizedOrigin, work));
  const latestPubDate = items.reduce<Date | undefined>((latest, item) => {
    if (!item.pubDate) return latest;
    if (!latest || item.pubDate.getTime() > latest.getTime()) return item.pubDate;
    return latest;
  }, undefined);

  const feed: RssFeed.Feed<Date, true> = {
    title: siteMeta.rssTitle,
    link: normalizedOrigin,
    description: siteMeta.description,
    language: siteMeta.inLanguage,
    ...(latestPubDate ? { lastBuildDate: latestPubDate } : {}),
    image: {
      url: `${normalizedOrigin}${siteMeta.logoPath}`,
      title: siteMeta.rssTitle,
      link: normalizedOrigin,
    },
    atom: {
      links: [
        {
          href: `${normalizedOrigin}${siteMeta.rssPath}`,
          rel: 'self',
          type: 'application/rss+xml',
        },
      ],
    },
    items,
  };

  return generateRssFeed(feed, { strict: true });
};

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event);
  const origin = resolveSiteOrigin(config.public.siteUrl, getRequestURL(event).origin);
  const apiBaseUrl = resolveApiBaseUrl(config, true);

  let works: ReadonlyArray<PublicWorkSummary>;
  try {
    const result = await createServerPublicApiClient(apiBaseUrl).works.list({
      query: {
        page: 1,
        limit: RSS_FEED_ITEM_LIMIT,
        sortType: 'UPDATE',
      },
    });
    works = result.items;
  } catch {
    setResponseStatus(event, 503, 'Service Unavailable');
    setResponseHeader(event, 'content-type', 'text/plain; charset=utf-8');
    setResponseHeader(event, 'cache-control', 'no-store');
    return 'Service Unavailable';
  }

  setResponseHeader(event, 'content-type', 'application/rss+xml; charset=utf-8');

  return buildRssFeedXml(origin, works);
});

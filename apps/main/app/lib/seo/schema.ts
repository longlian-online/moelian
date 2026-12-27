import type {
  Book,
  BreadcrumbList,
  Chapter,
  CollectionPage,
  ComicSeries,
  CreativeWorkSeason,
  Graph,
  ItemList,
  ListItem,
  Organization,
  Thing,
  WebSite,
} from 'schema-dts';

import { siteMeta } from '#shared/seo/site-meta';
import { resolveSiteOrigin } from '#shared/utils/site-origin';
import type { PublicWorkDetail } from '@moelian/contracts/public';

import { buildWorkSeoDescription, extractSeoGenreTags, SEO_SECTION_TITLES } from './metadata';
import {
  buildCanonicalUrl,
  resolveWorkCanonicalPath,
  resolveWorkSeoCoverUrl,
  toAbsoluteUrl,
} from './url';

const MAX_BOOK_SCHEMA_CHAPTERS = 24;

export interface SeoBreadcrumbItem {
  name: string;
  path?: string;
}

interface SeoCollectionListItem {
  name: string;
  path: string;
  image?: string | null;
}

export interface CollectionPageGraphOptions {
  name: string;
  description: string;
  path: string;
  breadcrumbs: ReadonlyArray<SeoBreadcrumbItem>;
  items?: ReadonlyArray<SeoCollectionListItem>;
}

export const buildSiteBaseGraph = (origin: string): Graph => {
  const normalizedOrigin = resolveSiteOrigin(origin, '');
  const organizationId = `${normalizedOrigin}/#organization`;
  const websiteId = `${normalizedOrigin}/#website`;

  const organization: Organization = {
    '@type': 'Organization',
    '@id': organizationId,
    name: siteMeta.name,
    url: `${normalizedOrigin}/`,
    logo: {
      '@type': 'ImageObject',
      url: toAbsoluteUrl(normalizedOrigin, siteMeta.logoPath),
    },
  };

  const website: WebSite = {
    '@type': 'WebSite',
    '@id': websiteId,
    name: siteMeta.name,
    description: siteMeta.description,
    url: `${normalizedOrigin}/`,
    inLanguage: siteMeta.inLanguage,
    publisher: { '@id': organizationId },
  };

  return {
    '@context': 'https://schema.org',
    '@graph': [organization, website],
  };
};

export const buildBreadcrumbNode = (
  origin: string,
  items: ReadonlyArray<SeoBreadcrumbItem>,
): BreadcrumbList => ({
  '@type': 'BreadcrumbList',
  itemListElement: items.map((entry, index): ListItem => {
    const listItem: ListItem = {
      '@type': 'ListItem',
      position: index + 1,
      name: entry.name,
    };
    if (entry.path !== undefined) {
      listItem.item = buildCanonicalUrl(origin, entry.path);
    }
    return listItem;
  }),
});

export const buildWorkPageGraph = (
  origin: string,
  work: PublicWorkDetail,
  contentType: 'manga' | 'novel',
): Graph => {
  const normalizedOrigin = resolveSiteOrigin(origin, '');
  const workPath = resolveWorkCanonicalPath(contentType, work.id);
  const workUrl = buildCanonicalUrl(normalizedOrigin, workPath);
  const image = resolveWorkSeoCoverUrl(work, normalizedOrigin, siteMeta.logoPath);
  const description = buildWorkSeoDescription(work);
  const genreTags = extractSeoGenreTags(work.tags);
  const groupName = work.group?.trim();
  const dateModified = work.updatedAt ?? work.lastChapterPublishedAt ?? undefined;
  const datePublished = work.publishedAt ?? undefined;

  const sectionPath = contentType === 'manga' ? '/manga' : '/novel';
  const sectionName = contentType === 'manga' ? SEO_SECTION_TITLES.manga : SEO_SECTION_TITLES.novel;

  const breadcrumb = buildBreadcrumbNode(normalizedOrigin, [
    { name: siteMeta.name, path: '/' },
    { name: sectionName, path: sectionPath },
    { name: work.title, path: workPath },
  ]);

  const commonBase = {
    '@id': `${workUrl}#work`,
    name: work.title,
    url: workUrl,
    image,
    description,
    inLanguage: siteMeta.inLanguage,
    isAccessibleForFree: true,
    isPartOf: { '@id': `${normalizedOrigin}/#website` },
    author: { '@type': 'Person' as const, name: work.author },
    ...(groupName ? { translator: { '@type': 'Organization' as const, name: groupName } } : {}),
    ...(genreTags.length > 0 ? { genre: genreTags } : {}),
    ...(datePublished ? { datePublished } : {}),
    ...(dateModified ? { dateModified } : {}),
  };

  let workNode: ComicSeries | Book;
  if (contentType === 'manga') {
    const seasonPart: CreativeWorkSeason | undefined =
      work.publishedChapterCount > 0
        ? {
            '@type': 'CreativeWorkSeason',
            name: `${work.title}（共 ${work.publishedChapterCount} 话）`,
            numberOfEpisodes: work.publishedChapterCount,
          }
        : undefined;
    workNode = {
      '@type': 'ComicSeries',
      ...commonBase,
      ...(seasonPart ? { hasPart: seasonPart } : {}),
    };
  } else {
    const chapterParts: Array<Chapter> =
      work.chapters.length > 0
        ? work.chapters.slice(0, MAX_BOOK_SCHEMA_CHAPTERS).map((chapter): Chapter => ({
            '@type': 'Chapter',
            position: chapter.sortOrder,
            name: chapter.title,
          }))
        : work.publishedChapterCount > 0
          ? [
              {
                '@type': 'Chapter',
                position: work.publishedChapterCount,
                name: work.lastChapterTitle ?? `第${work.publishedChapterCount}章`,
              },
            ]
          : [];
    workNode = {
      '@type': 'Book',
      bookFormat: 'https://schema.org/EBook',
      ...commonBase,
      ...(chapterParts.length > 0 ? { hasPart: chapterParts } : {}),
    };
  }

  return {
    '@context': 'https://schema.org',
    '@graph': [workNode, breadcrumb],
  };
};

export const buildCollectionPageGraph = (
  origin: string,
  options: CollectionPageGraphOptions,
): Graph => {
  const normalizedOrigin = resolveSiteOrigin(origin, '');
  const pageUrl = buildCanonicalUrl(normalizedOrigin, options.path);
  const itemListId = `${pageUrl}#item-list`;
  const items = options.items ?? [];

  const collectionPage: CollectionPage = {
    '@type': 'CollectionPage',
    '@id': `${pageUrl}#collection`,
    name: options.name,
    description: options.description,
    url: pageUrl,
    inLanguage: siteMeta.inLanguage,
    isPartOf: { '@id': `${normalizedOrigin}/#website` },
    ...(items.length > 0 ? { mainEntity: { '@id': itemListId } } : {}),
  };

  const graphNodes: Array<Thing> = [collectionPage];

  if (items.length > 0) {
    const itemList: ItemList = {
      '@type': 'ItemList',
      '@id': itemListId,
      numberOfItems: items.length,
      itemListElement: items.map((item, index): ListItem => {
        const listItem: ListItem = {
          '@type': 'ListItem',
          position: index + 1,
          name: item.name,
          url: buildCanonicalUrl(normalizedOrigin, item.path),
        };
        const image = item.image?.trim();
        if (image) {
          listItem.image = toAbsoluteUrl(normalizedOrigin, image);
        }
        return listItem;
      }),
    };
    graphNodes.push(itemList);
  }

  graphNodes.push(buildBreadcrumbNode(normalizedOrigin, options.breadcrumbs));

  return {
    '@context': 'https://schema.org',
    '@graph': graphNodes,
  };
};

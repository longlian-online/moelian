import { describe, expect, it } from 'vitest';

import { ContentType, LengthType, SerialStatus, TagKind } from '@moelian/contracts/common';
import type { PublicWorkDetail } from '@moelian/contracts/public';
import {
  buildBreadcrumbNode,
  buildCollectionPageGraph,
  buildSiteBaseGraph,
  buildWorkPageGraph,
} from '~/lib/seo/schema';

const ORIGIN = 'https://moelian.longlian.online/';

const createSampleWork = (overrides: Partial<PublicWorkDetail> = {}): PublicWorkDetail => ({
  id: 101,
  title: '终将成为你',
  coverUrl: 'https://storage.moelian.longlian.online/Cover/a.webp!cover_md',
  shareCoverUrl: 'https://storage.moelian.longlian.online/Cover/a.webp!cover_share',
  author: '仲谷鳰',
  group: '星尘汉化组',
  contentType: ContentType.Manga,
  lengthType: LengthType.Long,
  serialStatus: SerialStatus.Completed,
  description: '一段关于喜欢的校园百合故事。',
  tags: [
    { id: 1, name: '校园', kind: TagKind.Genre },
    { id: 2, name: 'HE', kind: TagKind.Ending },
  ],
  publishedChapterCount: 45,
  lastChapterSortOrder: 45,
  lastChapterPublishedAt: '2026-12-20T08:00:00.000Z',
  publishedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-12-25T10:00:00.000Z',
  lastChapterTitle: '第四十五话',
  chapters: [
    { id: 1001, title: '第一话', sortOrder: 1, pageCount: 32, wordCount: null },
    { id: 1002, title: '第二话', sortOrder: 2, pageCount: 28, wordCount: null },
  ],
  ...overrides,
});

describe('强类型 JSON-LD @graph 构造器', () => {
  it('buildSiteBaseGraph 输出 Organization + WebSite 且不注入已废弃的 SearchAction', () => {
    const graph = buildSiteBaseGraph(ORIGIN);
    expect(graph['@context']).toBe('https://schema.org');
    expect(graph['@graph']).toHaveLength(2);
    expect(graph['@graph'][0]).toMatchObject({
      '@type': 'Organization',
      '@id': 'https://moelian.longlian.online/#organization',
      name: 'moelian',
      logo: {
        '@type': 'ImageObject',
        url: 'https://moelian.longlian.online/icons/pwa-512.png',
      },
    });
    expect(graph['@graph'][1]).toMatchObject({
      '@type': 'WebSite',
      '@id': 'https://moelian.longlian.online/#website',
      url: 'https://moelian.longlian.online/',
      inLanguage: 'zh-CN',
    });
    expect(JSON.stringify(graph)).not.toContain('SearchAction');
  });

  it('buildWorkPageGraph 为漫画输出 ComicSeries、三级面包屑并严格过滤结局标签', () => {
    const graph = buildWorkPageGraph(ORIGIN, createSampleWork(), 'manga');
    expect(graph['@graph']).toHaveLength(2);
    const workNode = graph['@graph'][0];
    const breadcrumb = graph['@graph'][1];

    expect(workNode).toMatchObject({
      '@type': 'ComicSeries',
      name: '终将成为你',
      url: 'https://moelian.longlian.online/manga/101',
      image: 'https://storage.moelian.longlian.online/Cover/a.webp!cover_share',
      inLanguage: 'zh-CN',
      author: { '@type': 'Person', name: '仲谷鳰' },
      translator: { '@type': 'Organization', name: '星尘汉化组' },
      genre: ['校园'],
      datePublished: '2026-01-01T00:00:00.000Z',
      dateModified: '2026-12-25T10:00:00.000Z',
      hasPart: {
        '@type': 'CreativeWorkSeason',
        numberOfEpisodes: 45,
      },
    });
    expect(JSON.stringify(workNode)).not.toContain('HE');

    expect(breadcrumb).toEqual(
      buildBreadcrumbNode(ORIGIN, [
        { name: 'moelian', path: '/' },
        { name: '漫画列表', path: '/manga' },
        { name: '终将成为你', path: '/manga/101' },
      ]),
    );
  });

  it('buildWorkPageGraph 为小说输出 Book(EBook)、章节摘要并省略空 STAFF 与旧 API 缺失的 publishedAt', () => {
    const novel = createSampleWork({
      id: 202,
      title: '雪夜来信',
      group: null,
      contentType: ContentType.Novel,
      publishedAt: undefined,
      updatedAt: undefined,
      lastChapterPublishedAt: '2026-12-20T08:00:00.000Z',
      publishedChapterCount: 2,
      chapters: [
        { id: 2001, title: '第一章 初雪', sortOrder: 1, pageCount: null, wordCount: 3200 },
        { id: 2002, title: '第二章 来信', sortOrder: 2, pageCount: null, wordCount: 4100 },
      ],
    });
    const graph = buildWorkPageGraph(ORIGIN, novel, 'novel');
    const workNode = graph['@graph'][0];

    expect(workNode).toMatchObject({
      '@type': 'Book',
      bookFormat: 'https://schema.org/EBook',
      url: 'https://moelian.longlian.online/novel/202',
      dateModified: '2026-12-20T08:00:00.000Z',
      hasPart: [
        { '@type': 'Chapter', position: 1, name: '第一章 初雪' },
        { '@type': 'Chapter', position: 2, name: '第二章 来信' },
      ],
    });
    expect(workNode).not.toHaveProperty('translator');
    expect(workNode).not.toHaveProperty('datePublished');
    expect(workNode).not.toHaveProperty('numberOfPages');
  });

  it('buildCollectionPageGraph 输出 CollectionPage、ItemList 与面包屑', () => {
    const graph = buildCollectionPageGraph(ORIGIN, {
      name: '校园 - 作品分类',
      description: '浏览校园百合作品',
      path: '/classify/1',
      breadcrumbs: [
        { name: 'moelian', path: '/' },
        { name: '作品分类', path: '/classify' },
        { name: '校园', path: '/classify/1' },
      ],
      items: [
        {
          name: '终将成为你',
          path: '/manga/101',
          image: 'https://storage.moelian.longlian.online/Cover/a.webp!cover_sm',
        },
      ],
    });

    expect(graph['@graph']).toHaveLength(3);
    expect(graph['@graph'][0]).toMatchObject({
      '@type': 'CollectionPage',
      url: 'https://moelian.longlian.online/classify/1',
      mainEntity: { '@id': 'https://moelian.longlian.online/classify/1#item-list' },
    });
    expect(graph['@graph'][1]).toMatchObject({
      '@type': 'ItemList',
      numberOfItems: 1,
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: '终将成为你',
          url: 'https://moelian.longlian.online/manga/101',
          image: 'https://storage.moelian.longlian.online/Cover/a.webp!cover_sm',
        },
      ],
    });
  });
});

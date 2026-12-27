import { parseRssFeed } from 'feedsmith';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContentType, LengthType, SerialStatus, TagKind } from '@moelian/contracts/common';
import type { PublicWorkListOutput, PublicWorkSummary } from '@moelian/contracts/public';

import feedHandler, { buildRssFeedXml } from '../../../server/routes/feed.xml';

const { setResponseHeaderMock, setResponseStatusMock, useRuntimeConfigMock, getRequestURLMock } =
  vi.hoisted(() => {
    const setResponseHeader = vi.fn<(event: unknown, name: string, value: string) => void>();
    const setResponseStatus =
      vi.fn<(event: unknown, code: number, statusMessage?: string) => void>();
    const useRuntimeConfig = vi.fn<() => unknown>();
    const getRequestURL = vi.fn<() => URL>();
    vi.stubGlobal('defineEventHandler', <T>(handler: T) => handler);
    vi.stubGlobal('setResponseHeader', setResponseHeader);
    vi.stubGlobal('setResponseStatus', setResponseStatus);
    vi.stubGlobal('useRuntimeConfig', useRuntimeConfig);
    vi.stubGlobal('getRequestURL', getRequestURL);
    return {
      setResponseHeaderMock: setResponseHeader,
      setResponseStatusMock: setResponseStatus,
      useRuntimeConfigMock: useRuntimeConfig,
      getRequestURLMock: getRequestURL,
    };
  });

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: useRuntimeConfigMock,
}));
vi.mock('#app/composables/ssr', () => ({
  setResponseStatus: setResponseStatusMock,
}));

const sampleManga: PublicWorkSummary = {
  id: 101,
  title: '终将成为你',
  coverUrl: 'https://storage.moelian.longlian.online/Cover/101.webp!cover_md',
  author: '仲谷鳰',
  group: '青空汉化组',
  contentType: ContentType.Manga,
  lengthType: LengthType.Long,
  serialStatus: SerialStatus.Completed,
  description: '不明白恋爱为何物的少女小糸侑，遇见了无法接受告白的七海灯子。',
  tags: [
    { id: 1, name: '校园', kind: TagKind.Genre },
    { id: 2, name: '纯爱', kind: TagKind.Genre },
    { id: 9, name: 'HE', kind: TagKind.Ending },
  ],
  publishedChapterCount: 45,
  lastChapterSortOrder: 45,
  lastChapterPublishedAt: '2026-12-20T10:00:00.000Z',
  publishedAt: '2026-01-10T08:00:00.000Z',
  updatedAt: '2026-12-21T12:00:00.000Z',
};

const sampleNovelFallbackDate: PublicWorkSummary = {
  id: 202,
  title: '星海之约',
  coverUrl: 'https://storage.moelian.longlian.online/Cover/202.webp!cover_md',
  author: '白露未晞',
  group: null,
  contentType: ContentType.Novel,
  lengthType: LengthType.Short,
  serialStatus: SerialStatus.Serializing,
  description: '在冬夜天文台许下约定后的重逢故事。',
  tags: [
    { id: 3, name: '治愈', kind: TagKind.Genre },
    { id: 10, name: 'BE', kind: TagKind.Ending },
  ],
  publishedChapterCount: 12,
  lastChapterSortOrder: 12,
  lastChapterPublishedAt: null,
  publishedAt: '2026-06-01T08:00:00.000Z',
  updatedAt: '2026-12-22T09:30:00.000Z',
};

describe('feed.xml', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setResponseHeaderMock.mockReset();
    setResponseStatusMock.mockReset();
    useRuntimeConfigMock.mockReset();
    getRequestURLMock.mockReset();
  });

  it('生成严格合规的 RSS 2.0 XML，过滤结局标签，并使用本站 OG 卡片地址作为配图', () => {
    const xml = buildRssFeedXml('https://moelian.longlian.online///', [
      sampleManga,
      sampleNovelFallbackDate,
    ]);

    const parsed = parseRssFeed(xml);
    expect(parsed.title).toBe('moelian 最新更新');
    expect(parsed.link).toBe('https://moelian.longlian.online');
    expect(parsed.language).toBe('zh-CN');
    expect(parsed.atom?.links?.[0]).toMatchObject({
      href: 'https://moelian.longlian.online/feed.xml',
      rel: 'self',
      type: 'application/rss+xml',
    });

    expect(parsed.items).toHaveLength(2);
    const first = parsed.items?.[0];
    expect(first?.title).toBe('终将成为你');
    expect(first?.link).toBe('https://moelian.longlian.online/manga/101');
    expect(first?.guid).toEqual({
      value: 'https://moelian.longlian.online/manga/101',
      isPermaLink: true,
    });
    expect(first?.dc?.creators).toEqual(['仲谷鳰']);
    expect(first?.categories?.map((c) => c.name)).toEqual(['校园', '纯爱']);
    expect(first?.description).toBe(
      '长篇漫画·已完结·共45话（校园、纯爱）。不明白恋爱为何物的少女小糸侑，遇见了无法接受告白的七海灯子。',
    );
    expect(first?.description).not.toContain('HE');
    expect(first?.pubDate).toBe('Sun, 20 Dec 2026 10:00:00 GMT');
    expect(first?.media?.contents?.[0]).toMatchObject({
      url: 'https://moelian.longlian.online/_og/r/manga/101.png',
      type: 'image/png',
      medium: 'image',
      width: 1200,
      height: 630,
    });

    const second = parsed.items?.[1];
    expect(second?.link).toBe('https://moelian.longlian.online/novel/202');
    expect(second?.categories?.map((c) => c.name)).toEqual(['治愈']);
    expect(second?.description).not.toContain('BE');
    expect(second?.pubDate).toBe('Tue, 22 Dec 2026 09:30:00 GMT');
    expect(second?.media?.thumbnails?.[0]?.url).toBe(
      'https://moelian.longlian.online/_og/r/novel/202.png',
    );

    // 严禁将第三方存储域名封面链接直接暴露在 RSS 中（规避阅读器 Referer 403）。
    expect(xml).not.toContain('storage.moelian.longlian.online');
  });

  it('兼容空列表、缺省日期、空白标题回退与 XML 控制字符/CDATA 边界', () => {
    const emptyXml = buildRssFeedXml('https://moelian.longlian.online', []);
    const parsedEmpty = parseRssFeed(emptyXml);
    expect(parsedEmpty.items ?? []).toHaveLength(0);
    expect(parsedEmpty.lastBuildDate).toBeUndefined();

    const edgeWork: PublicWorkSummary = {
      id: 303,
      title: '   \u0007  ',
      coverUrl: null,
      author: '作者\u0007A',
      group: null,
      contentType: ContentType.Manga,
      lengthType: LengthType.Short,
      serialStatus: SerialStatus.Serializing,
      description: '含特殊字符 ]]> 与 <特典>\u0008 正文',
      tags: [{ id: 1, name: '日常\u000B', kind: TagKind.Genre }],
      publishedChapterCount: 1,
      lastChapterSortOrder: 1,
      lastChapterPublishedAt: null,
      publishedAt: null,
    };

    const edgeXml = buildRssFeedXml('https://moelian.longlian.online', [edgeWork]);
    expect(edgeXml).not.toContain('\u0007');
    expect(edgeXml).not.toContain('\u0008');
    const parsedEdge = parseRssFeed(edgeXml);
    expect(parsedEdge.items?.[0]?.title).toBe('未命名作品');
    expect(parsedEdge.items?.[0]?.dc?.creators).toEqual(['作者A']);
    expect(parsedEdge.items?.[0]?.pubDate).toBeUndefined();
    expect(parsedEdge.items?.[0]?.categories?.map((c) => c.name)).toEqual(['日常']);
  });

  it('路由处理器通过公开 oRPC 无凭据拉取最新 20 部作品并设置 RSS 响应头', async () => {
    const payload: PublicWorkListOutput = {
      items: [sampleManga],
      total: 1,
    };

    useRuntimeConfigMock.mockReturnValue({
      apiInternalBaseUrl: 'http://127.0.0.1:3001',
      public: {
        siteUrl: 'https://moelian.longlian.online/',
        apiBaseUrl: 'https://api.moelian.longlian.online',
      },
    });
    getRequestURLMock.mockReturnValue(new URL('http://127.0.0.1:3000/feed.xml'));

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const fakeEvent = {} as Parameters<typeof feedHandler>[0];
    const xml = await feedHandler(fakeEvent);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = fetchSpy.mock.calls[0] ?? [];
    const actualUrl =
      requestUrl instanceof Request
        ? requestUrl.url
        : requestUrl instanceof URL
          ? requestUrl.href
          : String(requestUrl);
    expect(actualUrl).toContain('http://127.0.0.1:3001/public/works');
    expect(actualUrl).toContain('limit=20');
    expect(actualUrl).toContain('sortType=UPDATE');
    expect(requestInit?.credentials).toBe('omit');
    expect(requestInit?.signal).toBeInstanceOf(AbortSignal);
    expect(setResponseHeaderMock).toHaveBeenCalledTimes(1);
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      fakeEvent,
      'content-type',
      'application/rss+xml; charset=utf-8',
    );
    expect(xml).toContain('https://moelian.longlian.online/manga/101');
  });

  it('上游 API 故障时返回 503 与 Cache-Control: no-store 且零内网地址泄露', async () => {
    useRuntimeConfigMock.mockReturnValue({
      apiInternalBaseUrl: 'http://127.0.0.1:3001',
      public: {
        siteUrl: 'https://moelian.longlian.online',
        apiBaseUrl: 'https://api.moelian.longlian.online',
      },
    });
    getRequestURLMock.mockReturnValue(new URL('http://127.0.0.1:3000/feed.xml'));
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('connect ECONNREFUSED'));

    const fakeEvent = {} as Parameters<typeof feedHandler>[0];
    const body = await feedHandler(fakeEvent);

    expect(setResponseStatusMock).toHaveBeenCalledWith(fakeEvent, 503, 'Service Unavailable');
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      fakeEvent,
      'content-type',
      'text/plain; charset=utf-8',
    );
    expect(setResponseHeaderMock).toHaveBeenCalledWith(fakeEvent, 'cache-control', 'no-store');
    expect(body).toBe('Service Unavailable');
    expect(body).not.toContain('127.0.0.1');

    // 上游返回非 2xx HTTP 错误时同样降级为 503 + no-store。
    setResponseStatusMock.mockReset();
    setResponseHeaderMock.mockReset();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('Internal Error', { status: 500 }),
    );
    const httpErrBody = await feedHandler(fakeEvent);
    expect(setResponseStatusMock).toHaveBeenCalledWith(fakeEvent, 503, 'Service Unavailable');
    expect(setResponseHeaderMock).toHaveBeenCalledWith(fakeEvent, 'cache-control', 'no-store');
    expect(httpErrBody).toBe('Service Unavailable');
  });
});

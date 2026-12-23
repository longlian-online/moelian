import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContentType } from '@moelian/contracts/common';
import type { PublicSitemapOutput } from '@moelian/contracts/public';

import sitemapHandler, { buildSitemapXml, escapeXml } from '../../../server/routes/sitemap.xml';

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

describe('sitemap.xml', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setResponseHeaderMock.mockReset();
    setResponseStatusMock.mockReset();
    useRuntimeConfigMock.mockReset();
    getRequestURLMock.mockReset();
  });

  it('转义 XML 特殊字符并正确生成静态、作品与分类条目', () => {
    expect(escapeXml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&apos;');

    const data: PublicSitemapOutput = {
      works: [
        { id: 10, contentType: ContentType.Manga, updatedAt: '2026-12-08T10:00:00.000Z' },
        { id: 20, contentType: ContentType.Novel, updatedAt: '2026-12-08T11:00:00.000Z' },
      ],
      tags: [{ id: 3, updatedAt: '2026-12-07T09:00:00.000Z' }],
    };

    const xml = buildSitemapXml('https://moelian.example.com/?a=1&b=2/', data);

    expect(xml).toContain('<loc>https://moelian.example.com/?a=1&amp;b=2/manga</loc>');
    expect(xml).toContain('<loc>https://moelian.example.com/?a=1&amp;b=2/novel</loc>');
    expect(xml).toContain('<loc>https://moelian.example.com/?a=1&amp;b=2/classify</loc>');
    expect(xml).toContain(
      '<url><loc>https://moelian.example.com/?a=1&amp;b=2/manga/10</loc><lastmod>2026-12-08T10:00:00.000Z</lastmod></url>',
    );
    expect(xml).toContain(
      '<url><loc>https://moelian.example.com/?a=1&amp;b=2/novel/20</loc><lastmod>2026-12-08T11:00:00.000Z</lastmod></url>',
    );
    expect(xml).toContain(
      '<url><loc>https://moelian.example.com/?a=1&amp;b=2/classify/3</loc><lastmod>2026-12-07T09:00:00.000Z</lastmod></url>',
    );
  });

  it('路由处理器通过公开 oRPC 端点获取索引并交由 routeRules 输出缓存头', async () => {
    const payload: PublicSitemapOutput = {
      works: [{ id: 7, contentType: ContentType.Novel, updatedAt: '2026-12-08T12:00:00.000Z' }],
      tags: [{ id: 2, updatedAt: '2026-12-08T08:00:00.000Z' }],
    };

    useRuntimeConfigMock.mockReturnValue({
      apiInternalBaseUrl: 'http://127.0.0.1:3001',
      public: {
        siteUrl: 'https://moelian.longlian.online/',
        apiBaseUrl: 'https://api.moelian.longlian.online',
      },
    });
    getRequestURLMock.mockReturnValue(new URL('http://127.0.0.1:3000/sitemap.xml'));

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const fakeEvent = {} as Parameters<typeof sitemapHandler>[0];
    const xml = await sitemapHandler(fakeEvent);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = fetchSpy.mock.calls[0] ?? [];
    const actualUrl =
      requestUrl instanceof Request
        ? requestUrl.url
        : requestUrl instanceof URL
          ? requestUrl.href
          : requestUrl;
    expect(actualUrl).toBe('http://127.0.0.1:3001/public/sitemap');
    expect(requestInit?.credentials).toBe('omit');
    expect(setResponseHeaderMock).toHaveBeenCalledTimes(1);
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      fakeEvent,
      'content-type',
      'application/xml; charset=utf-8',
    );
    expect(xml).toContain('<loc>https://moelian.longlian.online/novel/7</loc>');
    expect(xml).toContain('<loc>https://moelian.longlian.online/classify/2</loc>');
  });

  it('上游 API 不可用时返回 503 与 Cache-Control: no-store 且不泄露内网地址', async () => {
    useRuntimeConfigMock.mockReturnValue({
      apiInternalBaseUrl: 'http://127.0.0.1:3001',
      public: {
        siteUrl: 'https://moelian.longlian.online',
        apiBaseUrl: 'https://api.moelian.longlian.online',
      },
    });
    getRequestURLMock.mockReturnValue(new URL('http://127.0.0.1:3000/sitemap.xml'));
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));

    const fakeEvent = {} as Parameters<typeof sitemapHandler>[0];
    const body = await sitemapHandler(fakeEvent);

    expect(setResponseStatusMock).toHaveBeenCalledWith(fakeEvent, 503, 'Service Unavailable');
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      fakeEvent,
      'content-type',
      'text/plain; charset=utf-8',
    );
    expect(setResponseHeaderMock).toHaveBeenCalledWith(fakeEvent, 'cache-control', 'no-store');
    expect(body).toBe('Service Unavailable');
    expect(body).not.toContain('127.0.0.1');
  });
});

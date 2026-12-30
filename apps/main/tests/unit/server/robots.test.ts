import { afterEach, describe, expect, it, vi } from 'vitest';

import { ROBOTS_DISALLOWED_PATHS } from '#shared/seo/indexability';

import robotsHandler, { buildRobotsTxt } from '../../../server/routes/robots.txt';

const { setResponseHeaderMock, useRuntimeConfigMock, getRequestURLMock } = vi.hoisted(() => {
  const setResponseHeader = vi.fn<(event: unknown, name: string, value: string) => void>();
  const useRuntimeConfig = vi.fn<() => unknown>();
  const getRequestURL = vi.fn<() => URL>();
  vi.stubGlobal('defineEventHandler', <T>(handler: T) => handler);
  vi.stubGlobal('setResponseHeader', setResponseHeader);
  vi.stubGlobal('useRuntimeConfig', useRuntimeConfig);
  vi.stubGlobal('getRequestURL', getRequestURL);
  return {
    setResponseHeaderMock: setResponseHeader,
    useRuntimeConfigMock: useRuntimeConfig,
    getRequestURLMock: getRequestURL,
  };
});

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: useRuntimeConfigMock,
}));

describe('robots.txt', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setResponseHeaderMock.mockReset();
    useRuntimeConfigMock.mockReset();
    getRequestURLMock.mockReset();
  });

  it('仅屏蔽带筛选参数链接，保留固定 noindex 页面、章节页与协议端点可被抓取识别 X-Robots-Tag', () => {
    const content = buildRobotsTxt('https://moelian.longlian.online///');

    expect(content).toContain('User-agent: *\nAllow: /\n');
    for (const disallowed of ROBOTS_DISALLOWED_PATHS) {
      expect(content).toContain(`Disallow: ${disallowed}\n`);
    }
    expect(content).toContain('Disallow: /*?sort=\n');
    expect(content).toContain('Disallow: /*&sort=\n');
    expect(content).toContain('Disallow: /*?length=\n');
    expect(content).toContain('Disallow: /*?status=\n');
    expect(content).toContain('Disallow: /*?page=\n');
    expect(content).not.toContain('Disallow: /search');
    expect(content).not.toContain('Disallow: /shelf');
    expect(content).not.toContain('Disallow: /setting');
    expect(content).not.toContain('Disallow: /_og');
    expect(content).not.toContain('Disallow: /feed.xml');
    expect(content).not.toContain('Disallow: /sitemap.xml');
    expect(content).not.toContain('Disallow: /manga/chapter');
    expect(content).not.toContain('Disallow: /novel/chapter');
    expect(content).not.toContain('Disallow: /contact');
    expect(content).toContain('Sitemap: https://moelian.longlian.online/sitemap.xml\n');
  });

  it('路由处理器优先使用 siteUrl、设置纯文本响应头并将缓存头完全交由 routeRules 管理', () => {
    useRuntimeConfigMock.mockReturnValue({
      public: {
        siteUrl: 'https://moelian.longlian.online/',
      },
    });
    getRequestURLMock.mockReturnValue(new URL('http://127.0.0.1:3000/robots.txt'));

    const fakeEvent = {} as Parameters<typeof robotsHandler>[0];
    const body = robotsHandler(fakeEvent);

    expect(setResponseHeaderMock).toHaveBeenCalledTimes(1);
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      fakeEvent,
      'content-type',
      'text/plain; charset=utf-8',
    );
    expect(body).toContain('Sitemap: https://moelian.longlian.online/sitemap.xml');

    useRuntimeConfigMock.mockReturnValue({
      public: { siteUrl: '  ' },
    });
    getRequestURLMock.mockReturnValue(new URL('https://preview.moelian.test/robots.txt'));
    expect(robotsHandler(fakeEvent)).toContain('Sitemap: https://preview.moelian.test/sitemap.xml');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';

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

  it('屏蔽交互页与带筛选参数链接，同时保留章节页与反馈页可被抓取识别 noindex', () => {
    const content = buildRobotsTxt('https://moelian.longlian.online/');

    expect(content).toContain('User-agent: *\nAllow: /\n');
    for (const disallowed of [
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
    ]) {
      expect(content).toContain(`Disallow: ${disallowed}\n`);
    }
    expect(content).not.toContain('Disallow: /manga/chapter');
    expect(content).not.toContain('Disallow: /novel/chapter');
    expect(content).not.toContain('Disallow: /contact');
    expect(content).toContain('Sitemap: https://moelian.longlian.online/sitemap.xml\n');
  });

  it('路由处理器优先使用 siteUrl 并设置纯文本响应头', () => {
    useRuntimeConfigMock.mockReturnValue({
      public: {
        siteUrl: 'https://moelian.longlian.online/',
      },
    });
    getRequestURLMock.mockReturnValue(new URL('http://127.0.0.1:3000/robots.txt'));

    const fakeEvent = {} as Parameters<typeof robotsHandler>[0];
    const body = robotsHandler(fakeEvent);

    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      fakeEvent,
      'content-type',
      'text/plain; charset=utf-8',
    );
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      fakeEvent,
      'cache-control',
      'public, max-age=3600',
    );
    expect(body).toContain('Sitemap: https://moelian.longlian.online/sitemap.xml');
  });
});

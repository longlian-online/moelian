import { afterEach, describe, expect, it, vi } from 'vitest';

import swrCachePlugin, {
  applyErrorNoCacheHeader,
  attachSwr304HeaderGuard,
  enforceErrorEventNoCacheHeader,
  enforceSwrBrowserRevalidationHeader,
  formatSwrBrowserCacheControl,
  isNuxtErrorRenderEvent,
  normalizeCachedRequestEvent,
  normalizeCachedUrl,
} from '../../../server/plugins/swr-cache';

const { getRouteRulesMock } = vi.hoisted(() => {
  const getRouteRules = vi.fn<(event: unknown) => { cache?: unknown }>();
  vi.stubGlobal('defineNitroPlugin', <T>(plugin: T) => plugin);
  vi.stubGlobal('getRouteRules', getRouteRules);
  return { getRouteRulesMock: getRouteRules };
});

vi.mock('#app/composables/manifest', () => ({
  getRouteRules: getRouteRulesMock,
}));

describe('swr-cache Nitro plugin', () => {
  afterEach(() => {
    getRouteRulesMock.mockReset();
  });

  it('normalizeCachedUrl 剥离查询参数、折叠重复斜杠、去尾斜杠并折叠小写路径', () => {
    expect(normalizeCachedUrl('/manga')).toBe('/manga');
    expect(normalizeCachedUrl('/manga/')).toBe('/manga');
    expect(normalizeCachedUrl('/MANGA///?tags=%E6%A0%A1%E5%9B%AD&utm=1')).toBe('/manga');
    expect(normalizeCachedUrl('/Manga//123/?ref=home')).toBe('/manga/123');
    expect(normalizeCachedUrl('/?utm_source=test')).toBe('/');
    expect(normalizeCachedUrl('?utm_source=test')).toBe('/');
  });

  it('normalizeCachedRequestEvent 仅对命中 cache 规则的 GET/HEAD 请求归一化规范路径', () => {
    const getEvent = {
      method: 'GET',
      _path: '/MANGA/?tags=1&key=abc',
      node: {
        req: {
          url: '/MANGA/?tags=1&key=abc',
          originalUrl: '/MANGA/?tags=1&key=abc',
        },
      },
    };
    expect(normalizeCachedRequestEvent(getEvent, true)).toBe(true);
    expect(getEvent._path).toBe('/manga');
    expect(getEvent.node.req.url).toBe('/manga');
    expect(getEvent.node.req.originalUrl).toBe('/manga');

    const headEvent = {
      method: 'HEAD',
      _path: '/Classify/12/?type=Manga',
      node: {
        req: {
          url: '/Classify/12/?type=Manga',
        },
      },
    };
    expect(normalizeCachedRequestEvent(headEvent, true)).toBe(true);
    expect(headEvent._path).toBe('/classify/12');
    expect(headEvent.node.req.url).toBe('/classify/12');

    const postEvent = {
      method: 'POST',
      _path: '/manga?tags=1',
      node: { req: { url: '/manga?tags=1' } },
    };
    expect(normalizeCachedRequestEvent(postEvent, true)).toBe(false);
    expect(postEvent.node.req.url).toBe('/manga?tags=1');

    const nonCachedEvent = {
      method: 'GET',
      _path: '/search?key=yuri&tab=manga',
      node: { req: { url: '/search?key=yuri&tab=manga' } },
    };
    expect(normalizeCachedRequestEvent(nonCachedEvent, false)).toBe(false);
    expect(nonCachedEvent.node.req.url).toBe('/search?key=yuri&tab=manga');

    const ogPath = `/_og/d/${['c_MoelianCard', 'title_Test'].join('%2C')}.png`;
    const ogEvent = {
      method: 'GET',
      _path: ogPath,
      node: {
        req: {
          url: ogPath,
          originalUrl: ogPath,
        },
      },
    };
    expect(normalizeCachedRequestEvent(ogEvent, true)).toBe(false);
    expect(ogEvent._path).toBe(ogPath);
    expect(ogEvent.node.req.url).toBe(ogPath);
    expect(ogEvent.node.req.originalUrl).toBe(ogPath);
  });

  it('applyErrorNoCacheHeader 仅对 statusCode >= 400 强制写入 no-store 并清理异大小写旧头', () => {
    const okResponse = { statusCode: 200, headers: { 'Cache-Control': 's-maxage=180' } };
    expect(applyErrorNoCacheHeader(okResponse)).toBe(false);
    expect(okResponse.headers['Cache-Control']).toBe('s-maxage=180');

    const notFoundResponse: { statusCode: number; headers: Record<string, unknown> } = {
      statusCode: 404,
      headers: { 'Cache-Control': 's-maxage=600' },
    };
    expect(applyErrorNoCacheHeader(notFoundResponse)).toBe(true);
    expect(notFoundResponse.headers['Cache-Control']).toBeUndefined();
    expect(notFoundResponse.headers['cache-control']).toBe('no-store');

    const unavailableResponse: { statusCode: number; headers?: Record<string, unknown> } = {
      statusCode: 503,
    };
    expect(applyErrorNoCacheHeader(unavailableResponse)).toBe(true);
    expect(unavailableResponse.headers?.['cache-control']).toBe('no-store');

    const nuxtErrorPageResponse: { statusCode: number; headers: Record<string, unknown> } = {
      statusCode: 200,
      headers: { 'Cache-Control': 'no-cache' },
    };
    expect(isNuxtErrorRenderEvent({ _path: '/__nuxt_error?statusCode=404' })).toBe(true);
    expect(isNuxtErrorRenderEvent({ context: { nuxt: { '~rendering-error': true } } })).toBe(true);
    expect(isNuxtErrorRenderEvent({ _path: '/manga' })).toBe(false);
    expect(applyErrorNoCacheHeader(nuxtErrorPageResponse, true)).toBe(true);
    expect(nuxtErrorPageResponse.headers['cache-control']).toBe('no-store');
  });

  it('enforceErrorEventNoCacheHeader 在 beforeResponse 兜底覆盖非 2xx 响应的 cache-control', () => {
    const setHeader = vi.fn<(name: string, value: string) => void>();
    expect(
      enforceErrorEventNoCacheHeader({
        node: { res: { statusCode: 200, headersSent: false, setHeader } },
      }),
    ).toBe(false);
    expect(setHeader).not.toHaveBeenCalled();

    expect(
      enforceErrorEventNoCacheHeader({
        node: { res: { statusCode: 500, headersSent: false, setHeader } },
      }),
    ).toBe(true);
    expect(setHeader).toHaveBeenCalledWith('cache-control', 'no-store');

    setHeader.mockReset();
    expect(
      enforceErrorEventNoCacheHeader({
        node: { res: { statusCode: 500, headersSent: true, setHeader } },
      }),
    ).toBe(false);
    expect(setHeader).not.toHaveBeenCalled();
  });

  it('formatSwrBrowserCacheControl 与 enforceSwrBrowserRevalidationHeader 为 L1 SWR 响应补齐浏览器侧 max-age=0', () => {
    const swrRule = { swr: true, maxAge: 180, staleMaxAge: 3600 };

    expect(
      formatSwrBrowserCacheControl('s-maxage=180, stale-while-revalidate=3600', swrRule, 200),
    ).toBe('public, max-age=0, s-maxage=180, stale-while-revalidate=3600');
    expect(
      formatSwrBrowserCacheControl(
        'public, s-maxage=180, stale-while-revalidate=3600',
        swrRule,
        200,
      ),
    ).toBe('max-age=0, public, s-maxage=180, stale-while-revalidate=3600');
    expect(formatSwrBrowserCacheControl('max-age=180', swrRule, 304)).toBe(
      'public, max-age=0, s-maxage=180, stale-while-revalidate=3600',
    );
    expect(formatSwrBrowserCacheControl(undefined, swrRule, 200)).toBeNull();
    expect(formatSwrBrowserCacheControl('   ', swrRule, 304)).toBeNull();
    expect(
      formatSwrBrowserCacheControl('s-maxage=180, stale-while-revalidate=3600', swrRule, 302),
    ).toBeNull();
    expect(formatSwrBrowserCacheControl('no-store', swrRule, 200)).toBeNull();
    expect(formatSwrBrowserCacheControl('private, max-age=60', swrRule, 200)).toBeNull();
    expect(
      formatSwrBrowserCacheControl('public, max-age=0, s-maxage=180', swrRule, 200),
    ).toBeNull();
    expect(formatSwrBrowserCacheControl('s-maxage=180', undefined, 200)).toBeNull();

    const setHeader = vi.fn<(name: string, value: string) => void>();
    const getHeader = vi
      .fn<(name: string) => unknown>()
      .mockImplementation((name) =>
        name === 'cache-control' ? 's-maxage=180, stale-while-revalidate=3600' : undefined,
      );
    expect(
      enforceSwrBrowserRevalidationHeader(
        {
          method: 'GET',
          node: { res: { statusCode: 200, headersSent: false, getHeader, setHeader } },
        },
        swrRule,
      ),
    ).toBe(true);
    expect(setHeader).toHaveBeenCalledWith(
      'cache-control',
      'public, max-age=0, s-maxage=180, stale-while-revalidate=3600',
    );

    // 非 GET/HEAD、非 200/304、无原始 cache-control 或含 Set-Cookie 的响应一律不补写 SWR 缓存头。
    setHeader.mockReset();
    expect(
      enforceSwrBrowserRevalidationHeader(
        {
          method: 'POST',
          node: { res: { statusCode: 200, headersSent: false, getHeader, setHeader } },
        },
        swrRule,
      ),
    ).toBe(false);
    expect(
      enforceSwrBrowserRevalidationHeader(
        {
          method: 'GET',
          node: { res: { statusCode: 302, headersSent: false, getHeader, setHeader } },
        },
        swrRule,
      ),
    ).toBe(false);
    expect(
      enforceSwrBrowserRevalidationHeader(
        {
          method: 'GET',
          node: {
            res: {
              statusCode: 200,
              headersSent: false,
              getHeader: () => undefined,
              setHeader,
            },
          },
        },
        swrRule,
      ),
    ).toBe(false);
    expect(
      enforceSwrBrowserRevalidationHeader(
        {
          method: 'GET',
          node: {
            res: {
              statusCode: 200,
              headersSent: false,
              getHeader: (name) =>
                name === 'set-cookie'
                  ? ['session=secret']
                  : 's-maxage=180, stale-while-revalidate=3600',
              setHeader,
            },
          },
        },
        swrRule,
      ),
    ).toBe(false);
    expect(setHeader).not.toHaveBeenCalled();

    const endMock = vi.fn<() => string>(() => 'ended');
    const set304Header = vi.fn<(name: string, value: string) => void>();
    const res304 = {
      statusCode: 304,
      headersSent: false,
      getHeader: (name: string) =>
        name === 'cache-control' ? 'public, max-age=180, s-maxage=180' : undefined,
      setHeader: set304Header,
      end: endMock,
    };
    const event304 = { method: 'GET', node: { res: res304 } };
    expect(attachSwr304HeaderGuard({ method: 'POST', node: { res: res304 } }, swrRule)).toBe(false);
    expect(attachSwr304HeaderGuard(event304, swrRule)).toBe(true);
    expect(attachSwr304HeaderGuard(event304, swrRule)).toBe(false);
    expect(res304.end()).toBe('ended');
    expect(set304Header).toHaveBeenCalledWith(
      'cache-control',
      'public, max-age=0, s-maxage=180, stale-while-revalidate=3600',
    );
    expect(endMock).toHaveBeenCalledTimes(1);
    expect(res304.end).toBe(endMock);
  });

  it('Nitro 插件正确挂载 request、render:before、render:response 与 beforeResponse 钩子', () => {
    const hooks = new Map<string, (...args: Array<unknown>) => void>();
    const fakeNitroApp = {
      hooks: {
        hook: (name: string, fn: (...args: Array<unknown>) => void) => {
          hooks.set(name, fn);
        },
      },
    };

    swrCachePlugin(fakeNitroApp as Parameters<typeof swrCachePlugin>[0]);

    expect(hooks.has('request')).toBe(true);
    expect(hooks.has('render:before')).toBe(true);
    expect(hooks.has('render:response')).toBe(true);
    expect(hooks.has('beforeResponse')).toBe(true);

    // 模拟 Nitro 真实的大小写敏感路由规则匹配器，验证混合大小写与双斜杠路径不再绕过 SWR。
    const swrRule = { cache: { swr: true, maxAge: 180 } };
    const cachedPaths = new Set(['/manga', '/manga/123', '/feed.xml']);
    getRouteRulesMock.mockImplementation((rawEvent) => {
      const path = (rawEvent as { path?: string; _path?: string }).path ?? '';
      return cachedPaths.has(path) ? swrRule : {};
    });

    const event: {
      method: string;
      _path: string;
      context: { _nitro?: { routeRules?: unknown } };
      node: { req: { url: string; originalUrl: string } };
    } = {
      method: 'GET',
      _path: '/Manga/?tags=校园',
      context: { _nitro: { routeRules: {} } },
      node: { req: { url: '/Manga/?tags=校园', originalUrl: '/Manga/?tags=校园' } },
    };
    hooks.get('request')?.(event);
    expect(event._path).toBe('/manga');
    expect(event.node.req.url).toBe('/manga');
    expect(event.node.req.originalUrl).toBe('/manga');
    expect(event.context._nitro?.routeRules).toEqual(swrRule);

    // 模拟 H3 分发阶段按原始路径覆写 event._path 与 req.url 后，render:before 再次归一化。
    event._path = '/MANGA/?evil=POISON';
    event.node.req.url = '/MANGA/?evil=POISON';
    hooks.get('render:before')?.({ event });
    expect(event._path).toBe('/manga');
    expect(event.node.req.url).toBe('/manga');

    const feedEvent = {
      method: 'GET',
      _path: '/Feed.xml?utm=1',
      context: { _nitro: { routeRules: {} } },
      node: { req: { url: '/Feed.xml?utm=1', originalUrl: '/Feed.xml?utm=1' } },
    };
    hooks.get('request')?.(feedEvent);
    expect(feedEvent._path).toBe('/feed.xml');
    expect(feedEvent.context._nitro.routeRules).toEqual(swrRule);

    // 非 SWR 路径（如 /Search）与 /_og/** 均不归一化。
    const searchEvent = {
      method: 'GET',
      _path: '/Search?key=yuri',
      context: { _nitro: { routeRules: {} } },
      node: { req: { url: '/Search?key=yuri', originalUrl: '/Search?key=yuri' } },
    };
    hooks.get('request')?.(searchEvent);
    expect(searchEvent._path).toBe('/Search?key=yuri');

    const ogEvent = {
      method: 'GET',
      _path: '/_og/d/c_MoelianCard.png',
      context: { _nitro: { routeRules: {} } },
      node: { req: { url: '/_og/d/c_MoelianCard.png', originalUrl: '/_og/d/c_MoelianCard.png' } },
    };
    hooks.get('request')?.(ogEvent);
    expect(ogEvent._path).toBe('/_og/d/c_MoelianCard.png');

    const response: { statusCode: number; headers: Record<string, unknown> } = {
      statusCode: 503,
      headers: {},
    };
    hooks.get('render:response')?.(response, { event: {} });
    expect(response.headers['cache-control']).toBe('no-store');

    const setHeader = vi.fn<(name: string, value: string) => void>();
    hooks.get('beforeResponse')?.({
      node: { res: { statusCode: 503, headersSent: false, setHeader } },
    });
    expect(setHeader).toHaveBeenCalledWith('cache-control', 'no-store');

    const swrSetHeader = vi.fn<(name: string, value: string) => void>();
    const swrGetHeader = vi
      .fn<(name: string) => unknown>()
      .mockImplementation((name) =>
        name === 'cache-control' ? 's-maxage=180, stale-while-revalidate=3600' : undefined,
      );
    hooks.get('beforeResponse')?.({
      method: 'GET',
      path: '/manga',
      node: {
        res: {
          statusCode: 200,
          headersSent: false,
          getHeader: swrGetHeader,
          setHeader: swrSetHeader,
        },
      },
    });
    expect(swrSetHeader).toHaveBeenCalledWith(
      'cache-control',
      'public, max-age=0, s-maxage=180, stale-while-revalidate=3600',
    );
  });
});

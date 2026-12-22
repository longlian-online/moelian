import { afterEach, describe, expect, it, vi } from 'vitest';

import swrCachePlugin, {
  applyErrorNoCacheHeader,
  enforceErrorEventNoCacheHeader,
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

  it('normalizeCachedUrl 剥离查询参数、去尾斜杠并折叠小写路径', () => {
    expect(normalizeCachedUrl('/manga')).toBe('/manga');
    expect(normalizeCachedUrl('/manga/')).toBe('/manga');
    expect(normalizeCachedUrl('/MANGA///?tags=%E6%A0%A1%E5%9B%AD&utm=1')).toBe('/manga');
    expect(normalizeCachedUrl('/Manga/123/?ref=home')).toBe('/manga/123');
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

    getRouteRulesMock.mockReturnValue({ cache: { swr: true, maxAge: 180 } });
    const event = {
      method: 'GET',
      _path: '/Manga/?tags=校园',
      node: { req: { url: '/Manga/?tags=校园', originalUrl: '/Manga/?tags=校园' } },
    };
    hooks.get('request')?.(event);
    expect(event.node.req.url).toBe('/manga');
    expect(event.node.req.originalUrl).toBe('/manga');

    // 模拟 H3 分发阶段按原始路径覆写 event._path 与 req.url 后，render:before 再次归一化。
    event._path = '/MANGA/?evil=POISON';
    event.node.req.url = '/MANGA/?evil=POISON';
    hooks.get('render:before')?.({ event });
    expect(event._path).toBe('/manga');
    expect(event.node.req.url).toBe('/manga');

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
  });
});

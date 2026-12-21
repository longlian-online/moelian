import { afterEach, describe, expect, it, vi } from 'vitest';

import swrCachePlugin, {
  applyErrorNoCacheHeader,
  normalizeCachedRequestEvent,
  stripQueryFromUrl,
} from '../../../server/plugins/swr-cache';

const { getRouteRulesMock } = vi.hoisted(() => {
  const getRouteRules = vi.fn<(event: unknown) => { cache?: unknown }>();
  vi.stubGlobal('defineNitroPlugin', <T>(plugin: T) => plugin);
  vi.stubGlobal('getRouteRules', getRouteRules);
  return {
    getRouteRulesMock: getRouteRules,
  };
});

vi.mock('#app/composables/manifest', () => ({
  getRouteRules: getRouteRulesMock,
}));

describe('swr-cache server plugin', () => {
  afterEach(() => {
    getRouteRulesMock.mockReset();
  });

  it('stripQueryFromUrl 剥离查询串并保底根路径', () => {
    expect(stripQueryFromUrl('/manga?tags=校园&key=abc')).toBe('/manga');
    expect(stripQueryFromUrl('/manga')).toBe('/manga');
    expect(stripQueryFromUrl('?utm_source=1')).toBe('/');
  });

  it('normalizeCachedRequestEvent 仅对命中缓存规则的 GET/HEAD 请求剥离 Query', () => {
    const getEvent = {
      method: 'GET',
      _path: '/manga?tags=校园',
      node: {
        req: {
          url: '/manga?tags=校园',
          originalUrl: '/manga?tags=校园',
        },
      },
    };
    expect(normalizeCachedRequestEvent(getEvent, true)).toBe(true);
    expect(getEvent._path).toBe('/manga');
    expect(getEvent.node.req.url).toBe('/manga');
    expect(getEvent.node.req.originalUrl).toBe('/manga');

    const headEvent = {
      method: 'HEAD',
      _path: '/classify/1?type=Manga',
      node: { req: { url: '/classify/1?type=Manga' } },
    };
    expect(normalizeCachedRequestEvent(headEvent, true)).toBe(true);
    expect(headEvent._path).toBe('/classify/1');
    expect(headEvent.node.req.url).toBe('/classify/1');

    const uncachedEvent = {
      method: 'GET',
      _path: '/search?key=终将',
      node: { req: { url: '/search?key=终将', originalUrl: '/search?key=终将' } },
    };
    expect(normalizeCachedRequestEvent(uncachedEvent, false)).toBe(false);
    expect(uncachedEvent.node.req.url).toBe('/search?key=终将');

    const postEvent = {
      method: 'POST',
      _path: '/manga?x=1',
      node: { req: { url: '/manga?x=1' } },
    };
    expect(normalizeCachedRequestEvent(postEvent, true)).toBe(false);
    expect(postEvent.node.req.url).toBe('/manga?x=1');
  });

  it('applyErrorNoCacheHeader 对 4xx/5xx 强制写入 no-store 且不改写 200 响应', () => {
    const okResponse: { statusCode: number; headers: Record<string, unknown> } = {
      statusCode: 200,
      headers: { 'content-type': 'text/html' },
    };
    expect(applyErrorNoCacheHeader(okResponse)).toBe(false);
    expect(okResponse.headers['cache-control']).toBeUndefined();

    const notFoundResponse: { statusCode: number; headers: Record<string, unknown> } = {
      statusCode: 404,
      headers: { 'Cache-Control': 's-maxage=600' },
    };
    expect(applyErrorNoCacheHeader(notFoundResponse)).toBe(true);
    expect(notFoundResponse.headers['Cache-Control']).toBeUndefined();
    expect(notFoundResponse.headers['cache-control']).toBe('no-store');

    const errorResponse: { statusCode: number; headers?: Record<string, unknown> } = {
      statusCode: 503,
    };
    expect(applyErrorNoCacheHeader(errorResponse)).toBe(true);
    expect(errorResponse.headers?.['cache-control']).toBe('no-store');
  });

  it('插件注册 request 与 render:response 钩子并按路由缓存规则协同生效', () => {
    const hooks = new Map<string, (...args: Array<unknown>) => void>();
    const fakeNitroApp = {
      hooks: {
        hook: (name: string, fn: (...args: Array<unknown>) => void) => {
          hooks.set(name, fn);
        },
      },
    };

    swrCachePlugin(fakeNitroApp as Parameters<typeof swrCachePlugin>[0]);

    const requestHook = hooks.get('request');
    const renderHook = hooks.get('render:response');
    expect(requestHook).toBeTypeOf('function');
    expect(renderHook).toBeTypeOf('function');

    getRouteRulesMock.mockReturnValue({ cache: { swr: true, maxAge: 180, staleMaxAge: 3600 } });
    const event = {
      method: 'GET',
      _path: '/manga?utm_source=test',
      node: { req: { url: '/manga?utm_source=test', originalUrl: '/manga?utm_source=test' } },
    };
    requestHook?.(event);
    expect(event.node.req.url).toBe('/manga');

    const response = { statusCode: 503, headers: {} as Record<string, unknown> };
    renderHook?.(response);
    expect(response.headers['cache-control']).toBe('no-store');
  });
});

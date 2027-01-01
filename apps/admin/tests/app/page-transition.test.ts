import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import type { ParsedLocation } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  classifyPageTransition,
  createRouterViewTransitionOptions,
  installUAVisualTransitionGuard,
  isTypedViewTransitionSupported,
  resolveRouteTransitionDescriptor,
  resolveViewTransitionTypeList,
} from '@/app/page-transition';
import type {
  PageTransitionInput,
  PageTransitionType,
  RouteTransitionDescriptor,
} from '@/app/page-transition';
import { createAppQueryClient } from '@/lib/query-client';
import { routeTree } from '@/routeTree.gen';

const createLocation = (pathname: string): ParsedLocation => ({
  href: pathname,
  publicHref: pathname,
  pathname,
  search: {},
  searchStr: '',
  state: { __TSR_index: 0 },
  hash: '',
  external: false,
});

const createTestAppRouter = () =>
  createRouter({
    routeTree,
    context: { queryClient: createAppQueryClient() },
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });

const stubTypedViewTransitionSupport = (supported: boolean): void => {
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: supported ? vi.fn<() => void>() : undefined,
  });
  vi.stubGlobal('CSS', {
    supports: vi.fn<(condition: string) => boolean>((condition) =>
      supported ? condition === 'selector(:active-view-transition-type(a))' : false,
    ),
  });
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: undefined,
  });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  });
});

describe('classifyPageTransition', () => {
  it('同路由筛选/分页变更、首次进入或归一化后相同路径均跳过过渡', () => {
    const topWorks: RouteTransitionDescriptor = { kind: 'top', index: 1 };
    const topHome: RouteTransitionDescriptor = { kind: 'top', index: 0 };

    const skippedCases: Array<PageTransitionInput> = [
      {
        fromPathname: '/works',
        toPathname: '/works',
        pathChanged: false,
        fromDescriptor: topWorks,
        toDescriptor: topWorks,
      },
      {
        fromPathname: undefined,
        toPathname: '/',
        pathChanged: true,
        fromDescriptor: { kind: 'unknown' },
        toDescriptor: topHome,
      },
      {
        fromPathname: '/works/',
        toPathname: '/works',
        pathChanged: true,
        fromDescriptor: topWorks,
        toDescriptor: topWorks,
      },
      {
        fromPathname: '',
        toPathname: '/',
        pathChanged: true,
        fromDescriptor: topHome,
        toDescriptor: topHome,
      },
    ];

    for (const input of skippedCases) {
      expect(classifyPageTransition(input)).toBe(false);
      expect(resolveViewTransitionTypeList(input)).toBe(false);
    }
  });

  it('一级侧栏路由之间按 staticData 菜单顺序返回 page-down / page-up', () => {
    const router = createTestAppRouter();
    const cases: Array<[string, string, PageTransitionType]> = [
      ['/', '/works', 'page-down'],
      ['/works', '/tags', 'page-down'],
      ['/tags', '/recommendations', 'page-down'],
      ['/recommendations', '/feedback', 'page-down'],
      ['/feedback', '/admins', 'page-down'],
      ['/admins', '/rate-limits', 'page-down'],
      ['/', '/admins', 'page-down'],
      ['/rate-limits', '/admins', 'page-up'],
      ['/admins', '/feedback', 'page-up'],
      ['/feedback', '/recommendations', 'page-up'],
      ['/recommendations', '/tags', 'page-up'],
      ['/feedback', '/works', 'page-up'],
      ['/works', '/', 'page-up'],
    ];

    for (const [fromPathname, toPathname, expected] of cases) {
      const input: PageTransitionInput = {
        fromPathname,
        toPathname,
        pathChanged: true,
        fromDescriptor: resolveRouteTransitionDescriptor(router, fromPathname),
        toDescriptor: resolveRouteTransitionDescriptor(router, toPathname),
      };
      expect(classifyPageTransition(input)).toBe(expected);
      expect(resolveViewTransitionTypeList(input)).toEqual(['page-studio', expected]);
    }
  });

  it('经真实 routeTree 解析 staticData：下钻/返回、二级同层与未知路由分类准确', () => {
    const router = createTestAppRouter();
    const classify = (fromPathname: string, toPathname: string) =>
      classifyPageTransition({
        fromPathname,
        toPathname,
        pathChanged: true,
        fromDescriptor: resolveRouteTransitionDescriptor(router, fromPathname),
        toDescriptor: resolveRouteTransitionDescriptor(router, toPathname),
      });

    expect(classify('/works', '/works/18')).toBe('page-forward');
    expect(classify('/', '/works/18')).toBe('page-forward');
    expect(classify('/works', '/works/new')).toBe('page-forward');
    expect(classify('/works/new', '/works/35')).toBe('page-forward');

    expect(classify('/works/18', '/works')).toBe('page-back');
    expect(classify('/works/new', '/works')).toBe('page-back');
    expect(classify('/works/18', '/tags')).toBe('page-back');

    expect(classify('/works/18', '/works/24')).toBe('page-fade');
    expect(classify('/works', '/unknown-route')).toBe('page-fade');
  });

  it('登录页与工作台之间切换返回独立整屏 page-auth', () => {
    const router = createTestAppRouter();
    expect(
      resolveViewTransitionTypeList({
        fromPathname: '/login',
        toPathname: '/',
        pathChanged: true,
        fromDescriptor: resolveRouteTransitionDescriptor(router, '/login'),
        toDescriptor: resolveRouteTransitionDescriptor(router, '/'),
      }),
    ).toEqual(['page-auth']);
    expect(
      resolveViewTransitionTypeList({
        fromPathname: '/works/18',
        toPathname: '/login',
        pathChanged: true,
        fromDescriptor: resolveRouteTransitionDescriptor(router, '/works/18'),
        toDescriptor: resolveRouteTransitionDescriptor(router, '/login'),
      }),
    ).toEqual(['page-auth']);
  });
});

describe('createRouterViewTransitionOptions', () => {
  it('浏览器不支持 Level 2 active-view-transition-type 时返回 false 静默回退', () => {
    const router = createTestAppRouter();
    stubTypedViewTransitionSupport(false);
    expect(isTypedViewTransitionSupported()).toBe(false);
    expect(createRouterViewTransitionOptions(() => router)).toBe(false);
  });

  it('支持时按路由 staticData 解析 types，并拦截隐藏标签页与系统手势预览', () => {
    const router = createTestAppRouter();
    stubTypedViewTransitionSupport(true);
    expect(isTypedViewTransitionSupported()).toBe(true);

    const options = createRouterViewTransitionOptions(() => router);
    expect(options).not.toBe(false);
    if (options === false || typeof options.types !== 'function') {
      throw new Error('Expected ViewTransitionOptions with types callback');
    }

    const locationChange = {
      fromLocation: createLocation('/'),
      toLocation: createLocation('/works'),
      pathChanged: true,
      hrefChanged: true,
      hashChanged: false,
    };
    expect(options.types(locationChange)).toEqual(['page-studio', 'page-down']);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    expect(options.types(locationChange)).toBe(false);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });

    const cleanupGuard = installUAVisualTransitionGuard();
    const popEvent = new PopStateEvent('popstate');
    Object.defineProperty(popEvent, 'hasUAVisualTransition', { value: true });
    window.dispatchEvent(popEvent);

    expect(options.types(locationChange)).toBe(false);
    expect(options.types(locationChange)).toEqual(['page-studio', 'page-down']);
    cleanupGuard();
  });
});

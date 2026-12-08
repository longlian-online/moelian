import type { ParsedLocation } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  classifyPageTransition,
  createRouterViewTransitionOptions,
  installUAVisualTransitionGuard,
  isTypedViewTransitionSupported,
  resolveViewTransitionTypeList,
} from '@/lib/page-transition';
import type { PageTransitionLocationInput, PageTransitionType } from '@/lib/page-transition';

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
    const skippedCases: ReadonlyArray<PageTransitionLocationInput> = [
      { fromPathname: '/works', toPathname: '/works', pathChanged: false },
      { fromPathname: undefined, toPathname: '/', pathChanged: true },
      { fromPathname: '/works/', toPathname: '/works', pathChanged: true },
      { fromPathname: '', toPathname: '/', pathChanged: true },
    ];

    for (const input of skippedCases) {
      expect(classifyPageTransition(input)).toBe(false);
      expect(resolveViewTransitionTypeList(input)).toBe(false);
    }
  });

  it('一级侧栏路由之间按菜单垂直顺序返回 page-down / page-up', () => {
    const cases: ReadonlyArray<readonly [string, string, PageTransitionType]> = [
      ['/', '/staging', 'page-down'],
      ['/staging', '/works', 'page-down'],
      ['/', '/works', 'page-down'],
      ['/works', '/tags', 'page-down'],
      ['/tags', '/feedback', 'page-down'],
      ['/feedback', '/admins', 'page-down'],
      ['/', '/admins', 'page-down'],
      ['/admins', '/feedback', 'page-up'],
      ['/feedback', '/works', 'page-up'],
      ['/works', '/staging', 'page-up'],
      ['/staging', '/', 'page-up'],
      ['/works', '/', 'page-up'],
    ];

    for (const [fromPathname, toPathname, expected] of cases) {
      expect(classifyPageTransition({ fromPathname, toPathname, pathChanged: true })).toBe(
        expected,
      );
      expect(
        resolveViewTransitionTypeList({ fromPathname, toPathname, pathChanged: true }),
      ).toEqual(['page-studio', expected]);
    }
  });

  it('层级下钻与返回返回 page-forward / page-back，二级同层切换与未知路由返回 page-fade', () => {
    expect(
      classifyPageTransition({
        fromPathname: '/works',
        toPathname: '/works/18',
        pathChanged: true,
      }),
    ).toBe('page-forward');
    expect(
      classifyPageTransition({ fromPathname: '/', toPathname: '/works/18', pathChanged: true }),
    ).toBe('page-forward');
    expect(
      classifyPageTransition({
        fromPathname: '/works',
        toPathname: '/works/new',
        pathChanged: true,
      }),
    ).toBe('page-forward');
    expect(
      classifyPageTransition({
        fromPathname: '/works/new',
        toPathname: '/works/35',
        pathChanged: true,
      }),
    ).toBe('page-forward');

    expect(
      classifyPageTransition({
        fromPathname: '/works/18',
        toPathname: '/works',
        pathChanged: true,
      }),
    ).toBe('page-back');
    expect(
      classifyPageTransition({
        fromPathname: '/works/new',
        toPathname: '/works',
        pathChanged: true,
      }),
    ).toBe('page-back');
    expect(
      classifyPageTransition({ fromPathname: '/works/18', toPathname: '/tags', pathChanged: true }),
    ).toBe('page-back');

    expect(
      classifyPageTransition({
        fromPathname: '/works/18',
        toPathname: '/works/24',
        pathChanged: true,
      }),
    ).toBe('page-fade');
    expect(
      classifyPageTransition({
        fromPathname: '/works',
        toPathname: '/unknown-route',
        pathChanged: true,
      }),
    ).toBe('page-fade');
  });

  it('登录页与工作台之间切换返回独立整屏 page-auth', () => {
    expect(
      resolveViewTransitionTypeList({ fromPathname: '/login', toPathname: '/', pathChanged: true }),
    ).toEqual(['page-auth']);
    expect(
      resolveViewTransitionTypeList({
        fromPathname: '/works/18',
        toPathname: '/login',
        pathChanged: true,
      }),
    ).toEqual(['page-auth']);
  });
});

describe('createRouterViewTransitionOptions', () => {
  it('浏览器不支持 Level 2 active-view-transition-type 时返回 false 静默回退', () => {
    stubTypedViewTransitionSupport(false);
    expect(isTypedViewTransitionSupported()).toBe(false);
    expect(createRouterViewTransitionOptions()).toBe(false);
  });

  it('支持时按路由解析 types，并拦截隐藏标签页与系统手势预览', () => {
    stubTypedViewTransitionSupport(true);
    expect(isTypedViewTransitionSupported()).toBe(true);

    const options = createRouterViewTransitionOptions();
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

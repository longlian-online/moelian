import { createORPCErrorFromJson } from '@orpc/client';
import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearLoginDisabledSession,
  resetAuthRefreshRuntimeForTests,
} from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import {
  buildLoginRedirect,
  LoginSearchSchema,
  sanitizeRedirectPath,
} from '@/features/auth/redirect';
import { resetOrpcAuthForTests } from '@/lib/orpc/client';
import { createAppQueryClient } from '@/lib/query-client';
import { routeTree } from '@/routeTree.gen';
import type { AuthTokenResponse } from '@moelian/contracts/auth';
import { APP_ERRORS } from '@moelian/contracts/errors';

import { jsonResponse, MOCK_ADMIN, setupTestAuthRuntime } from './auth-test-helpers';

const loadRouteAt = async (initialUrl: string) => {
  const queryClient = createAppQueryClient();
  const router = createRouter({
    routeTree,
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [initialUrl] }),
  });
  await router.load();
  return router;
};

describe('redirect sanitization', () => {
  it.each([
    ['协议相对路径', '//evil.com'],
    ['带路径协议相对路径', '//evil.com/works'],
    ['单点段归约协议相对绕过', '/.//evil.com'],
    ['双点段归约协议相对绕过', '/..//evil.com'],
    ['子路径点段归约协议相对绕过', '/a/..//evil.com'],
    ['点段归约登录页绕过', '/..//login'],
    ['单点段登录页循环', '/./login'],
    ['绝对 HTTPS 链接', 'https://evil.com/phish'],
    ['绝对 HTTP 链接', 'http://evil.com'],
    ['反斜杠绕过', '/\\evil.com'],
    ['javascript 伪协议', 'javascript:alert(1)'],
    ['前导换行控制字符', '\n/works'],
    ['内嵌回车控制字符', '/works\r\n/evil'],
    ['空字符串', ''],
    ['空白字符串', '   '],
    ['非字符串数值', 123],
    ['非前导斜杠路径', 'works/12'],
    ['登录页自身循环', '/login'],
    ['登录页带参循环', '/login?a=1'],
    ['登录页子路径循环', '/login/callback'],
    ['登录页大写变体', '/LOGIN?redirect=/'],
  ])('拦截恶意或无效重定向向量：%s', (_label, input) => {
    expect(sanitizeRedirectPath(input)).toBeUndefined();
    expect(LoginSearchSchema.parse({ redirect: input })).toEqual({ redirect: undefined });
  });

  it('保留合法站内相对路径、查询参数与哈希', () => {
    expect(sanitizeRedirectPath('/works/12?tab=chapters#top')).toBe('/works/12?tab=chapters#top');
    expect(LoginSearchSchema.parse({ redirect: '/works/12?tab=chapters#top' })).toEqual({
      redirect: '/works/12?tab=chapters#top',
    });
    expect(sanitizeRedirectPath('/')).toBe('/');
  });

  it('buildLoginRedirect 对首页返回 undefined 以保持 /login URL 简洁', () => {
    expect(buildLoginRedirect('/')).toBeUndefined();
    expect(buildLoginRedirect('/login')).toBeUndefined();
    expect(buildLoginRedirect('/?preset=7d')).toBe('/?preset=7d');
    expect(buildLoginRedirect('/works/42?tab=info')).toBe('/works/42?tab=info');
  });
});

describe('route staticData topology & loaders', () => {
  it.each([
    ['/', '/', '今日书房'],
    ['/works', '/works', '藏书室'],
    ['/works/new', '/works', '新书入库'],
    ['/works/42', '/works', '单作工作室'],
    ['/tags', '/tags', '标签策展墙'],
    ['/feedback', '/feedback', '读者来信'],
    ['/admins', '/admins', '站务成员'],
  ] as const)(
    '路径 %s 通过路由树 staticData 映射到侧栏 %s 与标题 %s',
    (pathname, navPath, title) => {
      const router = createRouter({
        routeTree,
        context: { queryClient: createAppQueryClient() },
        history: createMemoryHistory({ initialEntries: ['/'] }),
      });
      const [, , foundRoute] = router.getMatchedRoutes(pathname);
      expect(foundRoute?.options.staticData?.navPath).toBe(navPath);
      expect(foundRoute?.options.staticData?.title).toBe(title);
    },
  );

  it('未知路径 404 不匹配任何一级侧栏导航（不误亮首页 /）', () => {
    const router = createRouter({
      routeTree,
      context: { queryClient: createAppQueryClient() },
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    const [, , foundRoute] = router.getMatchedRoutes('/unknown-path');
    expect(foundRoute).toBeUndefined();
  });

  it('/works/$workId loader 对合法正整数 ID 预热缓存，非法 ID 零请求早退', async () => {
    resetOrpcAuthForTests();
    resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().setSession('active-token', MOCK_ADMIN);

    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ id: 42, title: '雪夜来信' }));
    vi.stubGlobal('fetch', fetchMock);

    await loadRouteAt('/works/abc');
    expect(fetchMock).not.toHaveBeenCalled();

    await loadRouteAt('/works/42');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.unstubAllGlobals();
    useAuthStore.getState().reset();
  });
});

describe('route beforeLoad guards', () => {
  let executeRefresh: ReturnType<typeof vi.fn<() => Promise<AuthTokenResponse>>>;
  let navigateToLogin: ReturnType<typeof vi.fn<(options: { preserveRedirect: boolean }) => void>>;

  beforeEach(() => {
    resetOrpcAuthForTests();
    resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().reset();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse({ items: [], total: 0 })),
    );
    executeRefresh = vi.fn<() => Promise<AuthTokenResponse>>();
    navigateToLogin = vi.fn<(options: { preserveRedirect: boolean }) => void>();
    setupTestAuthRuntime({ executeRefresh, navigateToLogin });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetOrpcAuthForTests();
    resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().reset();
  });

  it('/login 在 unauthenticated 态直接渲染且零刷新探测', async () => {
    useAuthStore.getState().clearSession('unauthenticated');

    const router = await loadRouteAt('/login?redirect=https://evil.com');

    expect(router.state.location.pathname).toBe('/login');
    expect(executeRefresh).not.toHaveBeenCalled();
  });

  it('/login 在 authenticated 态直接重定向至安全目标页', async () => {
    useAuthStore.getState().setSession('active-token', MOCK_ADMIN);

    const router = await loadRouteAt(`/login?redirect=${encodeURIComponent('/tags')}`);

    expect(router.state.location.pathname).toBe('/tags');
    expect(executeRefresh).not.toHaveBeenCalled();
  });

  it('/login 在 authenticated 态拦截点段绕过与外部链接并安全回落首页 /', async () => {
    useAuthStore.getState().setSession('active-token', MOCK_ADMIN);

    const evilRouter = await loadRouteAt(
      `/login?redirect=${encodeURIComponent('https://evil.com')}`,
    );
    expect(evilRouter.state.location.pathname).toBe('/');

    const dotSegmentRouter = await loadRouteAt(
      `/login?redirect=${encodeURIComponent('/.//evil.com')}`,
    );
    expect(dotSegmentRouter.state.location.pathname).toBe('/');
    expect(executeRefresh).not.toHaveBeenCalled();
  });

  it('/login 在 unknown 态水合成功自动跳转目标页，失败则留驻登录页', async () => {
    executeRefresh.mockResolvedValueOnce({ accessToken: 'hydrated-token', admin: MOCK_ADMIN });
    const hydratedRouter = await loadRouteAt('/login');
    expect(hydratedRouter.state.location.pathname).toBe('/');
    expect(executeRefresh).toHaveBeenCalledTimes(1);

    useAuthStore.getState().reset();
    executeRefresh.mockRejectedValueOnce(new Error('no cookie'));
    const guestRouter = await loadRouteAt('/login');
    expect(guestRouter.state.location.pathname).toBe('/login');
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(executeRefresh).toHaveBeenCalledTimes(2);
  });

  it('_authenticated 在 unknown 态水合成功直放行，失败则跳转 /login 且首页不附冗余 redirect', async () => {
    executeRefresh.mockResolvedValueOnce({ accessToken: 'hydrated-token', admin: MOCK_ADMIN });
    const hydratedRouter = await loadRouteAt('/');
    expect(hydratedRouter.state.location.pathname).toBe('/');
    expect(executeRefresh).toHaveBeenCalledTimes(1);

    useAuthStore.getState().reset();
    executeRefresh.mockRejectedValueOnce(new Error('unauthorized'));
    const failedRouter = await loadRouteAt('/');
    expect(failedRouter.state.location.pathname).toBe('/login');
    expect(failedRouter.state.location.searchStr).toBe('');
  });

  it('_authenticated 冷启动 unknown 态遇 403 ADMIN_DISABLED 不触发双重导航且清除 redirect 参数', async () => {
    executeRefresh.mockRejectedValueOnce(
      createORPCErrorFromJson({
        defined: true,
        code: 'ADMIN_DISABLED',
        message: APP_ERRORS.ADMIN_DISABLED.message,
        data: undefined,
      }),
    );

    const router = await loadRouteAt('/?preset=7d');

    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.searchStr).toBe('');
    expect(navigateToLogin).not.toHaveBeenCalled();
  });

  it('_authenticated 在 unauthenticated 态不触发刷新，保留非根路径查询串作为 redirect', async () => {
    useAuthStore.getState().clearSession('unauthenticated');

    const router = await loadRouteAt('/?preset=7d');

    expect(router.state.location.pathname).toBe('/login');
    expect(new URLSearchParams(router.state.location.searchStr).get('redirect')).toBe(
      '/?preset=7d',
    );
    expect(executeRefresh).not.toHaveBeenCalled();
  });

  it('历史禁用态（登录遭禁用或冷启动遭禁用后）不污染后续未登录深链导航的 redirect 参数', async () => {
    clearLoginDisabledSession();
    const afterLoginDisabledRouter = await loadRouteAt('/?preset=7d');
    expect(afterLoginDisabledRouter.state.location.pathname).toBe('/login');
    expect(
      new URLSearchParams(afterLoginDisabledRouter.state.location.searchStr).get('redirect'),
    ).toBe('/?preset=7d');

    useAuthStore.getState().reset();
    executeRefresh.mockRejectedValueOnce(
      createORPCErrorFromJson({
        defined: true,
        code: 'ADMIN_DISABLED',
        message: APP_ERRORS.ADMIN_DISABLED.message,
        data: undefined,
      }),
    );
    const coldDisabledRouter = await loadRouteAt('/?preset=7d');
    expect(coldDisabledRouter.state.location.searchStr).toBe('');

    const subsequentDeepLinkRouter = await loadRouteAt('/?preset=30d');
    expect(subsequentDeepLinkRouter.state.location.pathname).toBe('/login');
    expect(
      new URLSearchParams(subsequentDeepLinkRouter.state.location.searchStr).get('redirect'),
    ).toBe('/?preset=30d');
    expect(executeRefresh).toHaveBeenCalledTimes(1);
  });
});

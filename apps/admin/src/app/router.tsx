import { toast } from '@heroui/react';
import { createRouter } from '@tanstack/react-router';
import type { AnyRouter } from '@tanstack/react-router';

import type { AuthLogoutReason } from '@/features/auth/auth-channel';
import {
  clearLoginDisabledSession,
  configureAuthRuntime,
  invalidateSession,
  refreshSession,
  startAuthSync,
} from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import {
  buildLoginRedirect,
  DEFAULT_AUTHENTICATED_PATH,
  isLoginPathname,
  LOGIN_PATHNAME,
  sanitizeRedirectPath,
} from '@/features/auth/redirect';
import { uploadEngine } from '@/features/upload/engine';
import { useUploadDialogStore } from '@/features/upload/upload-dialog.store';
import { configureOrpcAuth, orpcClient } from '@/lib/orpc/client';
import { queryClient } from '@/lib/query-client';
import { RootNotFound } from '@/routes/__root';
import { routeTree } from '@/routeTree.gen';

import {
  createRouterViewTransitionOptions,
  installUAVisualTransitionGuard,
} from './page-transition';
import type {
  AppNavPath,
  RouteBreadcrumbStaticData,
  RouteTransitionDescriptor,
} from './page-transition';

const AUTH_LOGOUT_NOTICES: Readonly<
  Record<AuthLogoutReason, { readonly level: 'danger' | 'warning' | 'info'; readonly text: string }>
> = {
  disabled: { level: 'danger', text: '管理员账号已被禁用，已退出登录' },
  expired: { level: 'warning', text: '登录状态已过期，请重新登录' },
  manual: { level: 'info', text: '已退出登录' },
};

const notifyLogoutReason = (reason: AuthLogoutReason): void => {
  const notice = AUTH_LOGOUT_NOTICES[reason];
  toast[notice.level](notice.text);
};

installUAVisualTransitionGuard();

let transitionRouter: Pick<AnyRouter, 'getMatchedRoutes'> | null = null;

export const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultNotFoundComponent: RootNotFound,
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
  defaultPreloadDelay: 100,
  defaultViewTransition: createRouterViewTransitionOptions(() => transitionRouter),
});

transitionRouter = router;

// 在非懒加载入口同步注入认证适配与运行时并启动跨 Tab 监听，确保早于首个 beforeLoad。
configureOrpcAuth({
  getAccessToken: () => useAuthStore.getState().accessToken,
  isUnauthenticated: () => useAuthStore.getState().authStatus === 'unauthenticated',
  refreshSession,
  invalidateSession,
  clearLoginDisabledState: clearLoginDisabledSession,
});

configureAuthRuntime({
  executeRefresh: () => orpcClient.auth.refresh(),
  executeLogout: () => orpcClient.auth.logout(),
  clearQueryCache: () => {
    useUploadDialogStore.getState().close();
    void uploadEngine.resetSession();
    queryClient.clear();
  },
  navigateToLogin: ({ preserveRedirect }) => {
    const { location } = router.state;
    if (isLoginPathname(location.pathname)) {
      return;
    }
    const redirectTarget = preserveRedirect ? buildLoginRedirect(location.href) : undefined;
    void router.navigate({
      to: LOGIN_PATHNAME,
      search: { redirect: redirectTarget },
      replace: true,
    });
  },
  navigateAfterPeerLogin: () => {
    const { location } = router.state;
    if (!isLoginPathname(location.pathname)) {
      return;
    }
    const rawRedirect = new URLSearchParams(location.searchStr).get('redirect');
    const targetHref = sanitizeRedirectPath(rawRedirect) ?? DEFAULT_AUTHENTICATED_PATH;
    void router.navigate({ href: targetHref, replace: true });
  },
  notify: notifyLogoutReason,
});

startAuthSync();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
  interface StaticDataRouteOption {
    title?: string;
    navPath?: AppNavPath;
    breadcrumb?: RouteBreadcrumbStaticData;
    transition?: RouteTransitionDescriptor;
  }
}

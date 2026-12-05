import { Spinner, toast } from '@heroui/react';
import { createFileRoute, Link, Outlet, redirect, useRouterState } from '@tanstack/react-router';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { APP_NAV_ITEMS, AppShell } from '@/app/AppShell';
import type { AppNavItem, AppNavPath } from '@/app/AppShell';
import { DEFAULT_ADMINS_SEARCH } from '@/features/admins/search';
import { getLastInvalidationReason, refreshSession } from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { ChangePasswordDialog } from '@/features/auth/ChangePasswordDialog';
import { MemberMenu } from '@/features/auth/MemberMenu';
import { ProfileDialog } from '@/features/auth/ProfileDialog';
import {
  buildLoginRedirect,
  DEFAULT_AUTHENTICATED_PATH,
  LOGIN_PATHNAME,
} from '@/features/auth/redirect';
import { DEFAULT_FEEDBACK_SEARCH } from '@/features/feedback/search';
import { DEFAULT_TAGS_SEARCH } from '@/features/tags/search';
import { resolveMainSiteUrl } from '@/lib/env';

const NAV_PREFIX_PATHS: ReadonlyArray<AppNavPath> = APP_NAV_ITEMS.map((item) => item.path).filter(
  (path) => path !== DEFAULT_AUTHENTICATED_PATH,
);

const PAGE_TITLE_MAP: Readonly<Record<AppNavPath, string>> = {
  '/': '今日书房',
  '/works': '藏书室',
  '/tags': '标签',
  '/feedback': '读者来信',
  '/admins': '站务成员',
};

type WiredNavPath = Exclude<AppNavPath, '/works'>;

const WIRED_NAV_LINK_CONFIG = {
  '/': { to: '/', activeOptions: { exact: true } },
  '/tags': { to: '/tags', search: DEFAULT_TAGS_SEARCH },
  '/feedback': { to: '/feedback', search: DEFAULT_FEEDBACK_SEARCH },
  '/admins': { to: '/admins', search: DEFAULT_ADMINS_SEARCH },
} as const;

const isWiredNavPath = (path: AppNavPath): path is WiredNavPath => path in WIRED_NAV_LINK_CONFIG;

interface NavLinkRenderArgs {
  readonly item: AppNavItem;
  readonly active: boolean;
  readonly collapsed: boolean;
  readonly className: string;
  readonly content: ReactNode;
  readonly onSelect: () => void;
}

const renderShellNavItem = ({
  item,
  active,
  collapsed,
  className,
  content,
  onSelect,
}: NavLinkRenderArgs): ReactNode => {
  const sharedProps = {
    'aria-current': active ? ('page' as const) : undefined,
    className,
    title: collapsed ? item.label : undefined,
  };

  if (isWiredNavPath(item.path)) {
    const linkConfig = WIRED_NAV_LINK_CONFIG[item.path];
    return (
      <Link {...linkConfig} {...sharedProps} onClick={onSelect}>
        {content}
      </Link>
    );
  }

  return (
    <button
      {...sharedProps}
      type="button"
      onClick={() => {
        onSelect();
        toast.info(`${item.label}工作区将在后续切片接入`);
      }}
    >
      {content}
    </button>
  );
};

export const resolveActiveNavPath = (pathname: string): AppNavPath => {
  if (pathname === DEFAULT_AUTHENTICATED_PATH) {
    return DEFAULT_AUTHENTICATED_PATH;
  }
  for (const prefix of NAV_PREFIX_PATHS) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return prefix;
    }
  }
  return DEFAULT_AUTHENTICATED_PATH;
};

const AuthenticatedPending = () => (
  <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background text-muted">
    <Spinner color="accent" size="md" />
    <span className="text-xs">正在进入工作室…</span>
  </main>
);

const AuthenticatedLayout = () => {
  const [profileOpen, setProfileOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);

  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const activePath = resolveActiveNavPath(pathname);

  return (
    <AppShell
      activePath={activePath}
      mainSiteUrl={resolveMainSiteUrl()}
      overlaySlot={
        <>
          <ProfileDialog isOpen={profileOpen} onOpenChange={setProfileOpen} />
          <ChangePasswordDialog isOpen={passwordOpen} onOpenChange={setPasswordOpen} />
        </>
      }
      renderMemberSlot={({ collapsed, closeMobileDrawer }) => (
        <MemberMenu
          collapsed={collapsed}
          onOpenPassword={() => {
            closeMobileDrawer();
            setPasswordOpen(true);
          }}
          onOpenProfile={() => {
            closeMobileDrawer();
            setProfileOpen(true);
          }}
        />
      )}
      renderNavItem={renderShellNavItem}
      title={PAGE_TITLE_MAP[activePath]}
    >
      <Outlet />
    </AppShell>
  );
};

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async ({ location }) => {
    const { authStatus } = useAuthStore.getState();
    if (authStatus === 'authenticated') {
      return;
    }

    let preserveRedirect = true;
    if (authStatus === 'unknown') {
      const token = await refreshSession();
      if (token !== null || useAuthStore.getState().authStatus === 'authenticated') {
        return;
      }
      preserveRedirect = getLastInvalidationReason() !== 'disabled';
    }

    // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router beforeLoad 通过抛出 Redirect 响应触发重定向
    throw redirect({
      to: LOGIN_PATHNAME,
      search: { redirect: preserveRedirect ? buildLoginRedirect(location.href) : undefined },
      replace: true,
    });
  },
  pendingComponent: AuthenticatedPending,
  component: AuthenticatedLayout,
});

import { Skeleton, Spinner } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, Outlet, redirect, useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { APP_NAV_ITEMS, AppShell } from '@/app/AppShell';
import type { AppNavItem, AppNavPath } from '@/app/AppShell';
import { DevEnvBadge } from '@/components/DevEnvBadge';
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
import { DEFAULT_STAGING_SEARCH } from '@/features/staging/search';
import { createReadyStagingCountQueryOptions } from '@/features/staging/staging-helpers';
import { DEFAULT_TAGS_SEARCH } from '@/features/tags/search';
import { restoreAdminPendingUploads } from '@/features/upload/engine';
import { UploadCapsule } from '@/features/upload/UploadCapsule';
import { UploadPreFlightDialog } from '@/features/upload/UploadPreFlightDialog';
import { useUploadBeforeUnloadGuard } from '@/features/upload/useUploadBeforeUnloadGuard';
import { DEFAULT_WORKS_SEARCH } from '@/features/works/work-search-params';
import { resolveMainSiteUrl } from '@/lib/env';
import { orpc } from '@/lib/orpc';
import { cn } from '@/lib/tv';
import { useUiStore } from '@/stores/ui.store';
import { PositiveIntIdParamSchema } from '@moelian/contracts/common';

const NAV_PREFIX_PATHS: ReadonlyArray<AppNavPath> = APP_NAV_ITEMS.map((item) => item.path).filter(
  (path) => path !== DEFAULT_AUTHENTICATED_PATH,
);

const PAGE_TITLE_MAP: Readonly<Record<AppNavPath, string>> = {
  '/': '今日书房',
  '/staging': '收稿整理台',
  '/works': '藏书室',
  '/tags': '标签策展墙',
  '/feedback': '读者来信',
  '/admins': '站务成员',
};

const WORK_STUDIO_PATH_RE = /^\/works\/([^/]+)$/;

const parseWorkStudioIdFromPath = (pathname: string): number | null => {
  const match = WORK_STUDIO_PATH_RE.exec(pathname);
  const rawSegment = match?.[1];
  if (rawSegment === undefined || rawSegment === 'new') {
    return null;
  }
  const parsed = PositiveIntIdParamSchema.safeParse(rawSegment);
  return parsed.success ? parsed.data : null;
};

const NAV_LINK_CONFIG = {
  '/': { to: '/', activeOptions: { exact: true } },
  '/staging': { to: '/staging', search: DEFAULT_STAGING_SEARCH },
  '/works': { to: '/works', search: DEFAULT_WORKS_SEARCH },
  '/tags': { to: '/tags', search: DEFAULT_TAGS_SEARCH },
  '/feedback': { to: '/feedback', search: DEFAULT_FEEDBACK_SEARCH },
  '/admins': { to: '/admins', search: DEFAULT_ADMINS_SEARCH },
} as const;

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
  const linkConfig = NAV_LINK_CONFIG[item.path];

  return (
    <Link
      {...linkConfig}
      aria-current={active ? 'page' : undefined}
      className={className}
      title={collapsed ? item.label : undefined}
      onClick={onSelect}
    >
      {content}
    </Link>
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

const AuthenticatedPending = () => {
  const sidebarCollapsed = useUiStore((state) => state.sidebarCollapsed);

  return (
    <div
      className="
        flex min-h-dvh bg-background
        lg:h-dvh lg:overflow-hidden
      "
    >
      <aside
        aria-hidden="true"
        className={cn(
          `
            hidden shrink-0 flex-col border-r border-separator bg-surface
            lg:flex
          `,
          sidebarCollapsed ? 'w-16' : 'w-55',
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-separator/80 px-4">
          {sidebarCollapsed ? (
            <Skeleton className="mx-auto size-7 rounded-lg" />
          ) : (
            <Skeleton className="h-4 w-24 rounded-md" />
          )}
        </div>
        <div className="flex flex-1 flex-col gap-2 p-3">
          {APP_NAV_ITEMS.map((item) => (
            <Skeleton key={item.path} className="h-9 w-full rounded-xl" />
          ))}
        </div>
        <div className="border-t border-separator/80 p-3">
          <Skeleton className="h-10 w-full rounded-xl" />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className="
            flex h-14 shrink-0 items-center justify-between border-b border-separator bg-surface
            px-5
          "
        >
          <Skeleton className="h-5 w-24 rounded-md" />
          <div className="flex items-center gap-3">
            <Skeleton className="h-7 w-20 rounded-lg" />
            <Skeleton className="h-7 w-14 rounded-lg" />
          </div>
        </header>
        <main className="flex flex-1 flex-col items-center justify-center gap-3 text-muted">
          <Spinner color="accent" size="md" />
          <span className="text-xs">正在进入工作室…</span>
        </main>
      </div>
    </div>
  );
};

const AuthenticatedLayout = () => {
  const [profileOpen, setProfileOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const adminId = useAuthStore((state) => state.admin?.id ?? null);

  useUploadBeforeUnloadGuard();

  useEffect(() => {
    if (adminId === null) {
      return;
    }
    void restoreAdminPendingUploads();
  }, [adminId]);

  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const activePath = resolveActiveNavPath(pathname);
  const isWorkCreatePage = pathname === '/works/new';
  const activeWorkId = parseWorkStudioIdFromPath(pathname);

  const readyStagingCountQuery = useQuery(createReadyStagingCountQueryOptions());
  const readyStagingTotal = readyStagingCountQuery.data?.total ?? 0;

  const activeWorkQuery = useQuery({
    ...orpc.admin.works.get.queryOptions({
      input: { params: { id: activeWorkId ?? 1 } },
    }),
    enabled: activeWorkId !== null,
  });

  const worksBreadcrumb = (
    <Link
      className="
        rounded-md px-1.5 py-0.5 text-sm font-medium text-muted transition-colors
        hover:bg-surface-secondary hover:text-foreground
      "
      search={DEFAULT_WORKS_SEARCH}
      to="/works"
    >
      藏书室
    </Link>
  );

  const shellBreadcrumb: ReactNode =
    isWorkCreatePage || activeWorkId !== null ? worksBreadcrumb : undefined;
  const shellTitle = isWorkCreatePage
    ? '新书入库'
    : activeWorkId !== null
      ? (activeWorkQuery.data?.title ?? '单作工作室')
      : PAGE_TITLE_MAP[activePath];

  return (
    <AppShell
      activePath={activePath}
      breadcrumb={shellBreadcrumb}
      envBadgeSlot={<DevEnvBadge />}
      mainSiteUrl={resolveMainSiteUrl()}
      navBadges={readyStagingTotal > 0 ? { '/staging': readyStagingTotal } : undefined}
      overlaySlot={
        <>
          <ProfileDialog isOpen={profileOpen} onOpenChange={setProfileOpen} />
          <ChangePasswordDialog isOpen={passwordOpen} onOpenChange={setPasswordOpen} />
          <UploadPreFlightDialog />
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
      title={shellTitle}
      uploadCapsuleSlot={<UploadCapsule />}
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

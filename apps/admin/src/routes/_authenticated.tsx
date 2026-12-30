import { Skeleton, Spinner } from '@heroui/react';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, Outlet, useMatch, useMatches } from '@tanstack/react-router';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { APP_NAV_ITEMS, AppShell } from '@/app/AppShell';
import type { AppNavPath } from '@/app/AppShell';
import type { RouteBreadcrumbStaticData } from '@/app/page-transition';
import { BrandMark } from '@/components/BrandMark';
import { DevEnvBadge } from '@/components/DevEnvBadge';
import { requireAuthenticatedBeforeLoad } from '@/features/auth/auth-guards';
import { ChangePasswordDialog } from '@/features/auth/ChangePasswordDialog';
import { MemberMenu } from '@/features/auth/MemberMenu';
import { ProfileDialog } from '@/features/auth/ProfileDialog';
import { UploadCapsule } from '@/features/upload/UploadCapsule';
import { UploadPreFlightDialogSlot } from '@/features/upload/UploadPreFlightDialogSlot';
import { useUploadBeforeUnloadGuard } from '@/features/upload/useUploadBeforeUnloadGuard';
import { buildWorkDetailQueryOptions } from '@/features/works/search';
import { resolveMainSiteUrl } from '@/lib/env';
import { cn } from '@/lib/tv';
import { useUiStore } from '@/stores/ui.store';
import { PositiveIntIdParamSchema } from '@moelian/contracts/common';

interface ShellRouteMeta {
  title: string;
  navPath: AppNavPath | null;
  breadcrumb?: RouteBreadcrumbStaticData;
}

const DEFAULT_SHELL_TITLE = '今日书房';

const WorkStudioShellTitle = ({ workId, fallback }: { workId: number; fallback: string }) => {
  const workQuery = useQuery(buildWorkDetailQueryOptions(workId));
  return workQuery.data?.title ?? fallback;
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
        <div
          className={cn(
            '@container flex h-14 shrink-0 items-center border-b border-separator/80',
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between gap-1 pr-2 pl-4',
          )}
        >
          {sidebarCollapsed ? (
            <Skeleton className="size-8 rounded-lg" />
          ) : (
            <>
              <BrandMark responsiveSuffix size="sm" />
              <Skeleton className="size-8 shrink-0 rounded-lg" />
            </>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-2 p-3">
          {APP_NAV_ITEMS.map((item) => (
            <Skeleton key={item.path} className="h-9 w-full rounded-xl" />
          ))}
        </div>
        <div
          className={cn(
            'flex h-16 shrink-0 items-center border-t border-separator',
            sidebarCollapsed ? 'px-2' : 'px-3',
          )}
        >
          <Skeleton
            className={sidebarCollapsed ? 'mx-auto size-10 rounded-xl' : 'h-10 w-full rounded-xl'}
          />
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

  useUploadBeforeUnloadGuard();

  const shellMeta: ShellRouteMeta = useMatches({
    select: (matches) => {
      let title = DEFAULT_SHELL_TITLE;
      let navPath: AppNavPath | null = null;
      let breadcrumb: RouteBreadcrumbStaticData | undefined;

      for (const match of matches) {
        const data = match.staticData;
        if (data.title !== undefined) {
          title = data.title;
        }
        if (data.navPath !== undefined) {
          navPath = data.navPath;
        }
        if (data.breadcrumb !== undefined) {
          breadcrumb = data.breadcrumb;
        }
      }

      return { title, navPath, breadcrumb };
    },
  });

  const workStudioMatch = useMatch({
    from: '/_authenticated/works/$workId',
    shouldThrow: false,
  });
  const parsedWorkId =
    workStudioMatch !== undefined
      ? PositiveIntIdParamSchema.safeParse(workStudioMatch.params.workId)
      : null;
  const activeWorkId = parsedWorkId?.success ? parsedWorkId.data : null;

  const shellBreadcrumb: ReactNode =
    shellMeta.breadcrumb !== undefined ? (
      <Link
        className="
          rounded-md px-1.5 py-0.5 text-sm font-medium text-muted transition-colors
          hover:bg-surface-secondary hover:text-foreground
        "
        to={shellMeta.breadcrumb.to}
      >
        {shellMeta.breadcrumb.label}
      </Link>
    ) : undefined;

  const shellTitle: ReactNode =
    activeWorkId !== null ? (
      <WorkStudioShellTitle fallback={shellMeta.title} workId={activeWorkId} />
    ) : (
      shellMeta.title
    );

  return (
    <AppShell
      activePath={shellMeta.navPath}
      breadcrumb={shellBreadcrumb}
      envBadgeSlot={<DevEnvBadge />}
      mainSiteUrl={resolveMainSiteUrl()}
      overlaySlot={
        <>
          <ProfileDialog isOpen={profileOpen} onOpenChange={setProfileOpen} />
          <ChangePasswordDialog isOpen={passwordOpen} onOpenChange={setPasswordOpen} />
          <UploadPreFlightDialogSlot />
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
      title={shellTitle}
      uploadCapsuleSlot={<UploadCapsule />}
    >
      <Outlet />
    </AppShell>
  );
};

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: ({ location }) => requireAuthenticatedBeforeLoad(location.href),
  pendingComponent: AuthenticatedPending,
  component: AuthenticatedLayout,
});

import { Button, Drawer, Separator } from '@heroui/react';
import {
  BookOpen,
  ExternalLink,
  Inbox,
  LayoutDashboard,
  Mail,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Tags,
  Users,
} from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import { useState } from 'react';
import type { ComponentType, ReactNode } from 'react';

import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { ResizeHandle } from '@/components/ResizeHandle';
import { cn, tv } from '@/lib/tv';
import {
  APP_SIDEBAR_DEFAULT_WIDTH,
  APP_SIDEBAR_MAX_WIDTH,
  APP_SIDEBAR_MIN_WIDTH,
  useUiStore,
} from '@/stores/ui.store';

import { APP_NAV_PATHS } from './nav';
import type { AppNavPath } from './nav';

export type { AppNavPath } from './nav';

export const COLLABORATION_URL = 'https://oa.longlian.online/';

export interface AppNavItem {
  readonly path: AppNavPath;
  readonly label: string;
  readonly icon: ComponentType<{ readonly className?: string; readonly strokeWidth?: number }>;
}

const NAV_BADGE_MAX_DISPLAY = 99;
const APP_SIDEBAR_WIDTH_CSS_VAR = '--app-sidebar-w' as const;
const APP_MAIN_MIN_WIDTH = 720;

const APP_NAV_META: Readonly<Record<AppNavPath, Omit<AppNavItem, 'path'>>> = {
  '/': { label: '概览', icon: LayoutDashboard },
  '/staging': { label: '收稿台', icon: Inbox },
  '/works': { label: '书库', icon: BookOpen },
  '/tags': { label: '标签', icon: Tags },
  '/feedback': { label: '读者来信', icon: Mail },
  '/admins': { label: '成员', icon: Users },
};

export const APP_NAV_ITEMS: ReadonlyArray<AppNavItem> = APP_NAV_PATHS.map((path) => {
  const meta = APP_NAV_META[path];
  return {
    path,
    label: meta.label,
    icon: meta.icon,
  };
});

interface AppNavRenderContext {
  readonly item: AppNavItem;
  readonly active: boolean;
  readonly collapsed: boolean;
  readonly className: string;
  readonly content: ReactNode;
  readonly onSelect: () => void;
}

interface AppMemberRenderContext {
  readonly collapsed: boolean;
  readonly isMobileDrawer: boolean;
  readonly closeMobileDrawer: () => void;
}

export interface AppShellProps {
  readonly title: string;
  readonly breadcrumb?: ReactNode;
  readonly activePath: AppNavPath;
  readonly navBadges?: Partial<Readonly<Record<AppNavPath, number>>>;
  readonly onNavigate?: (path: AppNavPath) => void;
  readonly renderNavItem?: (context: AppNavRenderContext) => ReactNode;
  readonly uploadCapsuleSlot?: ReactNode;
  readonly envBadgeSlot?: ReactNode;
  readonly memberSlot?: ReactNode;
  readonly renderMemberSlot?: (context: AppMemberRenderContext) => ReactNode;
  readonly overlaySlot?: ReactNode;
  readonly mainSiteUrl?: string;
  readonly children: ReactNode;
}

interface NavListProps {
  readonly activePath: AppNavPath;
  readonly collapsed: boolean;
  readonly indicatorId?: string;
  readonly navBadges?: Partial<Readonly<Record<AppNavPath, number>>>;
  readonly onSelectPath: (path: AppNavPath) => void;
  readonly renderNavItem?: (context: AppNavRenderContext) => ReactNode;
}

const navItemVariants = tv({
  base: `
    relative flex w-full studio-press items-center gap-2.5 rounded-xl px-3 py-2 text-sm
    transition-colors
  `,
  variants: {
    active: {
      true: 'font-medium text-accent-soft-foreground',
      false: `
        text-muted
        hover:bg-surface-secondary hover:text-foreground
      `,
    },
    collapsed: {
      true: 'justify-center px-0',
      false: '',
    },
  },
});

const NavList = ({
  activePath,
  collapsed,
  indicatorId,
  navBadges,
  onSelectPath,
  renderNavItem,
}: NavListProps) => (
  <nav aria-label="主导航" className="flex flex-col gap-1 px-2.5 py-3">
    {APP_NAV_ITEMS.map((item) => {
      const active = item.path === activePath;
      const Icon = item.icon;
      const onSelect = () => onSelectPath(item.path);
      const badgeCount = navBadges?.[item.path];
      const hasBadge = badgeCount !== undefined && badgeCount > 0;
      const badgeLabel =
        hasBadge && badgeCount > NAV_BADGE_MAX_DISPLAY
          ? `${NAV_BADGE_MAX_DISPLAY}+`
          : String(badgeCount ?? '');

      const className = navItemVariants({ active, collapsed });

      const content = (
        <>
          {active && indicatorId !== undefined ? (
            <MotionIndicator
              className="absolute inset-0 rounded-xl bg-accent-soft"
              layoutId={indicatorId}
            />
          ) : active ? (
            <span aria-hidden="true" className="absolute inset-0 rounded-xl bg-accent-soft" />
          ) : null}
          <span className="relative z-10 inline-flex min-w-0 items-center gap-2.5">
            <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            {collapsed ? null : <span className="truncate">{item.label}</span>}
            {collapsed && hasBadge ? (
              <span
                aria-hidden="true"
                className="
                  absolute -top-1 -right-1 size-2 rounded-full bg-accent ring-2 ring-surface
                "
                data-testid={`nav-badge-dot-${item.path}`}
              />
            ) : null}
          </span>
          {!collapsed && hasBadge ? (
            <span
              className={cn(
                `
                  relative z-10 ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-2xs leading-none
                  font-semibold tabular-nums
                `,
                active
                  ? 'bg-accent text-accent-foreground'
                  : 'bg-accent-soft text-accent-soft-foreground',
              )}
              data-testid={`nav-badge-${item.path}`}
            >
              {badgeLabel}
            </span>
          ) : null}
        </>
      );

      if (renderNavItem !== undefined) {
        return (
          <div key={item.path}>
            {renderNavItem({ item, active, collapsed, className, content, onSelect })}
          </div>
        );
      }

      return (
        <button
          key={item.path}
          aria-current={active ? 'page' : undefined}
          className={className}
          title={collapsed ? item.label : undefined}
          type="button"
          onClick={onSelect}
        >
          {content}
        </button>
      );
    })}
  </nav>
);

export const AppShell = ({
  title,
  breadcrumb,
  activePath,
  navBadges,
  onNavigate,
  renderNavItem,
  uploadCapsuleSlot,
  envBadgeSlot,
  memberSlot,
  renderMemberSlot,
  overlaySlot,
  mainSiteUrl = '/',
  children,
}: AppShellProps) => {
  const sidebarCollapsed = useUiStore((state) => state.sidebarCollapsed);
  const sidebarWidth = useUiStore((state) => state.sidebarWidth);
  const toggleSidebar = useUiStore((state) => state.toggleSidebar);
  const setSidebarWidth = useUiStore((state) => state.setSidebarWidth);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const isResizingDesktopSidebar = isResizingSidebar && !sidebarCollapsed;

  const handleToggleSidebar = () => {
    setIsResizingSidebar(false);
    toggleSidebar();
  };

  const hasMemberSlot = renderMemberSlot !== undefined || memberSlot !== undefined;
  const desktopMemberContent =
    renderMemberSlot !== undefined
      ? renderMemberSlot({
          collapsed: sidebarCollapsed,
          isMobileDrawer: false,
          closeMobileDrawer: () => undefined,
        })
      : memberSlot;
  const mobileMemberContent =
    renderMemberSlot !== undefined
      ? renderMemberSlot({
          collapsed: false,
          isMobileDrawer: true,
          closeMobileDrawer: () => setMobileNavOpen(false),
        })
      : memberSlot;

  const handleDesktopSelect = (path: AppNavPath) => {
    onNavigate?.(path);
  };

  const handleMobileSelect = (path: AppNavPath) => {
    onNavigate?.(path);
    setMobileNavOpen(false);
  };

  return (
    <div
      className="
        flex min-h-dvh w-full bg-background text-foreground
        lg:h-dvh lg:overflow-hidden
      "
    >
      <aside
        className={cn(
          `
            sticky top-0 hidden h-dvh shrink-0 flex-col bg-surface
            lg:flex lg:h-full
          `,
          !isResizingDesktopSidebar && 'studio-sidebar-width',
          sidebarCollapsed
            ? 'w-16 border-r border-separator'
            : 'w-(--app-sidebar-w,13.75rem) max-w-[min(320px,calc(100%-720px))] min-w-45',
        )}
        data-collapsed={sidebarCollapsed}
        data-testid="desktop-sidebar"
      >
        <div
          className={cn(
            'flex h-14 shrink-0 items-center border-b border-separator/80',
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4',
          )}
        >
          {sidebarCollapsed ? (
            <Button
              aria-label="展开侧边栏"
              isIconOnly
              size="sm"
              variant="ghost"
              onPress={handleToggleSidebar}
            >
              <PanelLeftOpen className="size-4 text-muted" strokeWidth={1.75} />
            </Button>
          ) : (
            <>
              <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="text-base font-semibold tracking-tight text-foreground">
                  moelian
                </span>
                <span className="text-xs font-medium text-accent">Studio</span>
              </div>
              <Button
                aria-label="折叠侧边栏"
                isIconOnly
                size="sm"
                variant="ghost"
                onPress={handleToggleSidebar}
              >
                <PanelLeftClose className="size-4 text-muted" strokeWidth={1.75} />
              </Button>
            </>
          )}
        </div>

        <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto">
          <LayoutGroup id="app-shell-desktop-nav">
            <NavList
              activePath={activePath}
              collapsed={sidebarCollapsed}
              indicatorId="app-shell-nav-active"
              navBadges={navBadges}
              renderNavItem={renderNavItem}
              onSelectPath={handleDesktopSelect}
            />
          </LayoutGroup>
        </div>

        {hasMemberSlot ? (
          <div className="shrink-0">
            <Separator />
            <div className={sidebarCollapsed ? 'p-2' : 'p-3'}>{desktopMemberContent}</div>
          </div>
        ) : null}
      </aside>

      {!sidebarCollapsed ? (
        <ResizeHandle
          aria-label="调整主导航侧栏宽度"
          className="
            hidden bg-separator
            lg:z-30 lg:flex
          "
          cssVar={APP_SIDEBAR_WIDTH_CSS_VAR}
          defaultValue={APP_SIDEBAR_DEFAULT_WIDTH}
          edge="right"
          max={APP_SIDEBAR_MAX_WIDTH}
          min={APP_SIDEBAR_MIN_WIDTH}
          minSiblingSize={APP_MAIN_MIN_WIDTH}
          testId="app-sidebar-resizer"
          value={sidebarWidth}
          onCommit={setSidebarWidth}
          onResizingChange={setIsResizingSidebar}
        />
      ) : null}

      <Drawer.Backdrop isOpen={mobileNavOpen} variant="blur" onOpenChange={setMobileNavOpen}>
        <Drawer.Content placement="left">
          <Drawer.Dialog className="w-65 max-w-[82vw] bg-surface p-0">
            <Drawer.Header
              className="
                flex h-14 flex-row items-center justify-between border-b border-separator px-4
              "
            >
              <Drawer.Heading className="flex items-baseline gap-1.5">
                <span className="text-base font-semibold tracking-tight text-foreground">
                  moelian
                </span>
                <span className="text-xs font-medium text-accent">Studio</span>
              </Drawer.Heading>
              <Drawer.CloseTrigger className="static" />
            </Drawer.Header>
            <Drawer.Body className="studio-scrollbar p-0">
              <NavList
                activePath={activePath}
                collapsed={false}
                navBadges={navBadges}
                renderNavItem={renderNavItem}
                onSelectPath={handleMobileSelect}
              />
            </Drawer.Body>
            {hasMemberSlot ? (
              <Drawer.Footer className="block border-t border-separator p-3">
                {mobileMemberContent}
              </Drawer.Footer>
            ) : null}
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>

      <div
        className="
          flex min-w-0 flex-1 flex-col
          lg:h-full lg:overflow-hidden
        "
      >
        <header
          className="
            sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b
            border-separator bg-background/92 px-4 backdrop-blur-md
            lg:px-7
          "
          data-studio-still-header=""
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Button
              aria-label="打开导航菜单"
              className="lg:hidden"
              isIconOnly
              size="sm"
              variant="ghost"
              onPress={() => setMobileNavOpen(true)}
            >
              <Menu className="size-4" strokeWidth={1.75} />
            </Button>
            <div className="flex min-w-0 flex-1 items-center gap-2" data-studio-header="">
              {breadcrumb ? (
                <div
                  className="
                    hidden items-center gap-1.5 text-sm text-muted
                    sm:flex
                  "
                >
                  {breadcrumb}
                  <span aria-hidden="true" className="text-border">
                    /
                  </span>
                </div>
              ) : null}
              <h1 className="truncate text-base font-semibold tracking-tight text-foreground">
                {title}
              </h1>
              {envBadgeSlot}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {uploadCapsuleSlot}
            {uploadCapsuleSlot ? (
              <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-separator" />
            ) : null}
            <a
              className="
                inline-flex h-8 studio-press items-center gap-1 rounded-lg px-2.5 text-xs
                leading-none font-medium text-muted transition-colors
                hover:bg-surface-secondary hover:text-foreground
              "
              href={COLLABORATION_URL}
              rel="noopener noreferrer"
              target="_blank"
            >
              <span>白箱</span>
              <ExternalLink
                aria-hidden="true"
                className="size-3 shrink-0 opacity-70"
                strokeWidth={1.75}
              />
            </a>
            <a
              className="
                inline-flex h-8 studio-press items-center gap-1 rounded-lg px-2.5 text-xs
                leading-none font-medium text-muted transition-colors
                hover:bg-surface-secondary hover:text-foreground
              "
              href={mainSiteUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              <span
                className="
                  hidden
                  sm:inline
                "
              >
                前往主站
              </span>
              <span className="sm:hidden">主站</span>
              <ExternalLink
                aria-hidden="true"
                className="size-3 shrink-0 opacity-70"
                strokeWidth={1.75}
              />
            </a>
          </div>
        </header>

        <main
          className="
            @container flex min-w-0 flex-1 flex-col
            lg:min-h-0 lg:overflow-hidden
          "
          data-studio-stage=""
        >
          {children}
        </main>
      </div>

      {overlaySlot}
    </div>
  );
};

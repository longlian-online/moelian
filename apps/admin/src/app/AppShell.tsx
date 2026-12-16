import { Button, Drawer } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import {
  BookOpen,
  ExternalLink,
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
import { ResizeHandle } from '@/components/resize/ResizeHandle';
import { cn, tv } from '@/lib/tv';
import {
  APP_SIDEBAR_DEFAULT_WIDTH,
  APP_SIDEBAR_MAX_WIDTH,
  APP_SIDEBAR_MIN_WIDTH,
  useUiStore,
} from '@/stores/ui.store';

import type { AppNavPath } from './page-transition';

export type { AppNavPath } from './page-transition';

export const COLLABORATION_URL = 'https://oa.longlian.online/';

export interface AppNavItem {
  readonly path: AppNavPath;
  readonly label: string;
  readonly icon: ComponentType<{ className?: string; strokeWidth?: number }>;
}

const APP_SIDEBAR_WIDTH_CSS_VAR = '--app-sidebar-w' as const;
const APP_MAIN_MIN_WIDTH = 720;

const APP_NAV_LINK_CONFIG = {
  '/': { to: '/', activeOptions: { exact: true } },
  '/works': { to: '/works' },
  '/tags': { to: '/tags' },
  '/feedback': { to: '/feedback' },
  '/admins': { to: '/admins' },
} as const;

export const APP_NAV_ITEMS: ReadonlyArray<AppNavItem> = [
  { path: '/', label: '概览', icon: LayoutDashboard },
  { path: '/works', label: '书库', icon: BookOpen },
  { path: '/tags', label: '标签', icon: Tags },
  { path: '/feedback', label: '读者来信', icon: Mail },
  { path: '/admins', label: '成员', icon: Users },
];

interface AppMemberRenderContext {
  collapsed: boolean;
  closeMobileDrawer: () => void;
}

export interface AppShellProps {
  title: ReactNode;
  breadcrumb?: ReactNode;
  activePath: AppNavPath | null;
  uploadCapsuleSlot?: ReactNode;
  envBadgeSlot?: ReactNode;
  renderMemberSlot?: (context: AppMemberRenderContext) => ReactNode;
  overlaySlot?: ReactNode;
  mainSiteUrl?: string;
  children: ReactNode;
}

interface NavListProps {
  activePath: AppNavPath | null;
  collapsed: boolean;
  indicatorId?: string;
  onSelect?: () => void;
}

const navItemVariants = tv({
  base: `
    relative flex h-9 w-full studio-press items-center gap-2.5 rounded-xl px-3 text-sm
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
      true: 'mx-auto w-9 justify-center px-0',
      false: '',
    },
  },
});

interface BrandLinkProps {
  onSelect?: () => void;
}

const BrandLink = ({ onSelect }: BrandLinkProps) => (
  <Link
    aria-label="moelian studio，返回首页"
    className="
      -ml-1.5 flex min-w-0 studio-press items-center gap-1.5 rounded-lg px-1.5 py-1
      transition-colors
      hover:bg-surface-secondary
      focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus
    "
    search={{}}
    to="/"
    onClick={onSelect}
  >
    <img
      alt=""
      aria-hidden="true"
      className="size-5 shrink-0 -translate-y-px object-contain select-none"
      decoding="async"
      height={20}
      src="/favicon-96x96.png"
      width={20}
    />
    <span className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap">
      <span className="text-base font-semibold tracking-tight text-foreground">moelian</span>
      <span
        className="
          hidden text-xs font-medium text-accent
          @[11rem]:inline
        "
      >
        studio
      </span>
    </span>
  </Link>
);

const NavList = ({ activePath, collapsed, indicatorId, onSelect }: NavListProps) => (
  <nav aria-label="主导航" className="flex flex-col gap-1 px-2.5 py-3">
    {APP_NAV_ITEMS.map((item) => {
      const active = item.path === activePath;
      const Icon = item.icon;
      const linkConfig = APP_NAV_LINK_CONFIG[item.path];

      return (
        <div key={item.path}>
          <Link
            {...linkConfig}
            aria-current={active ? 'page' : undefined}
            className={navItemVariants({ active, collapsed })}
            title={collapsed ? item.label : undefined}
            onClick={onSelect}
          >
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
            </span>
          </Link>
        </div>
      );
    })}
  </nav>
);

export const AppShell = ({
  title,
  breadcrumb,
  activePath,
  uploadCapsuleSlot,
  envBadgeSlot,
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

  const hasMemberSlot = renderMemberSlot !== undefined;
  const desktopMemberContent =
    renderMemberSlot?.({
      collapsed: sidebarCollapsed,
      closeMobileDrawer: () => undefined,
    }) ?? null;
  const mobileMemberContent =
    renderMemberSlot?.({
      collapsed: false,
      closeMobileDrawer: () => setMobileNavOpen(false),
    }) ?? null;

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
            '@container flex h-14 shrink-0 items-center border-b border-separator/80',
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between gap-1 pr-2 pl-4',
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
              <BrandLink />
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

        <div className="studio-scrollbar-auto min-h-0 flex-1 overflow-y-auto">
          <LayoutGroup id="app-shell-desktop-nav">
            <NavList
              activePath={activePath}
              collapsed={sidebarCollapsed}
              indicatorId="app-shell-nav-active"
            />
          </LayoutGroup>
        </div>

        {hasMemberSlot ? (
          <div
            className={cn(
              'flex h-16 shrink-0 items-center border-t border-separator',
              sidebarCollapsed ? 'px-2' : 'px-3',
            )}
          >
            <div className="min-w-0 flex-1">{desktopMemberContent}</div>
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
                @container flex h-14 flex-row items-center justify-between border-b border-separator
                px-4
              "
            >
              <Drawer.Heading className="min-w-0">
                <BrandLink onSelect={() => setMobileNavOpen(false)} />
              </Drawer.Heading>
              <Drawer.CloseTrigger className="static" />
            </Drawer.Header>
            <Drawer.Body className="studio-scrollbar-auto p-0">
              <NavList
                activePath={activePath}
                collapsed={false}
                onSelect={() => setMobileNavOpen(false)}
              />
            </Drawer.Body>
            {hasMemberSlot ? (
              <Drawer.Footer className="flex h-16 shrink-0 items-center border-t border-separator px-3 py-0">
                <div className="min-w-0 flex-1">{mobileMemberContent}</div>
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

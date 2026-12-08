import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_NAV_ITEMS, AppShell, COLLABORATION_URL } from '@/app/AppShell';
import type { AppNavPath } from '@/app/AppShell';
import { DevEnvBadge } from '@/components/DevEnvBadge';
import { APP_SIDEBAR_DEFAULT_WIDTH, useUiStore } from '@/stores/ui.store';

const MAIN_SITE_LINK_RE = /前往主站/;

const renderWithMotion = (node: ReactNode) =>
  render(
    <LazyMotion features={domLayout} strict>
      {node}
    </LazyMotion>,
  );

describe('AppShell', () => {
  beforeEach(() => {
    localStorage.clear();
    useUiStore.setState({
      sidebarCollapsed: false,
      sidebarWidth: APP_SIDEBAR_DEFAULT_WIDTH,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('渲染 6 项一级导航（含第 2 位收稿台）、高亮当前项并响应导航切换', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn<(path: AppNavPath) => void>();

    expect(APP_NAV_ITEMS.map((item) => item.path)).toEqual([
      '/',
      '/staging',
      '/works',
      '/tags',
      '/feedback',
      '/admins',
    ]);

    renderWithMotion(
      <AppShell activePath="/works" title="书库" onNavigate={onNavigate}>
        <div>工作区正文</div>
      </AppShell>,
    );

    for (const item of APP_NAV_ITEMS) {
      expect(screen.getByRole('button', { name: item.label })).toBeTruthy();
    }

    const activeButton = screen.getByRole('button', { name: '书库' });
    expect(activeButton.getAttribute('aria-current')).toBe('page');

    await user.click(screen.getByRole('button', { name: '收稿台' }));
    expect(onNavigate).toHaveBeenCalledWith('/staging');

    await user.click(screen.getByRole('button', { name: '读者来信' }));
    expect(onNavigate).toHaveBeenCalledWith('/feedback');
  });

  it('支持 navBadges 展开态暖色角标（含 99+ 封顶与 0 隐藏）及折叠态提示点', async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithMotion(
      <AppShell
        activePath="/"
        navBadges={{ '/staging': 12, '/works': 0, '/feedback': 120 }}
        title="今日书房"
      >
        <div>正文</div>
      </AppShell>,
    );

    expect(screen.getByTestId('nav-badge-/staging').textContent).toBe('12');
    expect(screen.getByTestId('nav-badge-/feedback').textContent).toBe('99+');
    expect(screen.queryByTestId('nav-badge-/works')).toBeNull();
    expect(screen.getByRole('button', { name: '书库' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(screen.queryByTestId('nav-badge-/staging')).toBeNull();
    expect(screen.getByTestId('nav-badge-dot-/staging')).toBeTruthy();
    expect(screen.queryByTestId('nav-badge-dot-/works')).toBeNull();

    rerender(
      <LazyMotion features={domLayout} strict>
        <AppShell activePath="/staging" navBadges={{ '/staging': 0 }} title="收稿整理台">
          <div>正文</div>
        </AppShell>
      </LazyMotion>,
    );
    expect(screen.queryByTestId('nav-badge-dot-/staging')).toBeNull();
  });

  it('顶栏固定输出白箱与主站外链并带安全 rel 属性', () => {
    renderWithMotion(
      <AppShell activePath="/" mainSiteUrl="https://moelian.example" title="今日书房">
        <div>正文</div>
      </AppShell>,
    );

    const collaborationLink = screen.getByRole('link', { name: '白箱' });
    expect(collaborationLink.getAttribute('href')).toBe(COLLABORATION_URL);
    expect(collaborationLink.getAttribute('target')).toBe('_blank');
    expect(collaborationLink.getAttribute('rel')).toBe('noopener noreferrer');

    const mainLink = screen.getByRole('link', { name: MAIN_SITE_LINK_RE });
    expect(mainLink.getAttribute('href')).toBe('https://moelian.example');
    expect(mainLink.getAttribute('target')).toBe('_blank');
    expect(mainLink.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('支持侧栏折叠记忆与三大插槽挂载', async () => {
    const user = userEvent.setup();

    renderWithMotion(
      <AppShell
        activePath="/"
        memberSlot={<div data-testid="member-slot">编辑小莲</div>}
        overlaySlot={<div data-testid="overlay-slot">全局上传抽屉</div>}
        title="概览"
        uploadCapsuleSlot={<button type="button">上传胶囊</button>}
      >
        <div>正文</div>
      </AppShell>,
    );

    expect(screen.getByTestId('member-slot')).toBeTruthy();
    expect(screen.getByTestId('overlay-slot')).toBeTruthy();
    expect(screen.getByRole('button', { name: '上传胶囊' })).toBeTruthy();

    const sidebar = screen.getByTestId('desktop-sidebar');
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');

    await user.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(sidebar.getAttribute('data-collapsed')).toBe('true');
    expect(useUiStore.getState().sidebarCollapsed).toBe(true);

    await user.click(screen.getByRole('button', { name: '展开侧边栏' }));
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');
  });

  it('顶栏支持挂载开发态环境徽章插槽，未配置环境或 local 时不渲染徽章', () => {
    vi.stubEnv('VITE_DEV_ENV_BADGE', 'sit');
    const { unmount } = renderWithMotion(
      <AppShell activePath="/" envBadgeSlot={<DevEnvBadge />} title="今日书房">
        <div>正文</div>
      </AppShell>,
    );

    const badge = screen.getByTestId('dev-env-badge');
    expect(badge.textContent).toContain('SIT');
    unmount();

    vi.stubEnv('VITE_DEV_ENV_BADGE', 'local');
    renderWithMotion(
      <AppShell activePath="/" envBadgeSlot={<DevEnvBadge />} title="今日书房">
        <div>正文</div>
      </AppShell>,
    );
    expect(screen.queryByTestId('dev-env-badge')).toBeNull();
  });

  it('顶栏支持挂载 breadcrumb 并在其与页面标题间渲染分隔符', () => {
    renderWithMotion(
      <AppShell activePath="/works" breadcrumb={<a href="/works">藏书室</a>} title="冬日茶话会">
        <div>正文</div>
      </AppShell>,
    );

    expect(screen.getByRole('link', { name: '藏书室' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '冬日茶话会' })).toBeTruthy();
  });

  it('主导航侧栏展开态支持拖拽调宽与双击复位，折叠态隐藏拖拽手柄且重展保留宽度', async () => {
    const user = userEvent.setup();
    renderWithMotion(
      <AppShell activePath="/" title="今日书房">
        <div>正文</div>
      </AppShell>,
    );

    const resizer = screen.getByRole('separator', { name: '调整主导航侧栏宽度' });
    expect(resizer.getAttribute('aria-valuenow')).toBe(String(APP_SIDEBAR_DEFAULT_WIDTH));

    fireEvent.pointerDown(resizer, { button: 0, pointerId: 1, clientX: 220 });
    fireEvent.pointerMove(resizer, { pointerId: 1, clientX: 280 });
    fireEvent.pointerUp(resizer, { pointerId: 1, clientX: 280 });
    expect(useUiStore.getState().sidebarWidth).toBe(280);

    await user.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(screen.queryByRole('separator', { name: '调整主导航侧栏宽度' })).toBeNull();

    await user.click(screen.getByRole('button', { name: '展开侧边栏' }));
    const restoredResizer = screen.getByRole('separator', { name: '调整主导航侧栏宽度' });
    expect(restoredResizer.getAttribute('aria-valuenow')).toBe('280');

    fireEvent.doubleClick(restoredResizer);
    expect(useUiStore.getState().sidebarWidth).toBe(APP_SIDEBAR_DEFAULT_WIDTH);
  });
});

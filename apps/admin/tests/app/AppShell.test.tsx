import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_NAV_ITEMS, AppShell, COLLABORATION_URL } from '@/app/AppShell';
import { DevEnvBadge } from '@/components/DevEnvBadge';
import { APP_SIDEBAR_DEFAULT_WIDTH, useUiStore } from '@/stores/ui.store';

import { renderWithAppRouter } from '../router-test-helpers';

const MAIN_SITE_LINK_RE = /前往主站/;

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

  it('渲染 8 项一级导航 Link、高亮当前项并经 Router 导航切换，activePath 为 null 时不误亮任何项', async () => {
    const user = userEvent.setup();

    expect(APP_NAV_ITEMS.map((item) => item.path)).toEqual([
      '/',
      '/works',
      '/tags',
      '/recommendations',
      '/featured',
      '/feedback',
      '/admins',
      '/rate-limits',
    ]);

    const { router, unmount } = renderWithAppRouter(
      <AppShell activePath="/works" title="藏书室">
        <div>工作区正文</div>
      </AppShell>,
      '/works',
    );

    for (const item of APP_NAV_ITEMS) {
      expect(await screen.findByRole('link', { name: item.label })).toBeTruthy();
    }

    const activeLink = screen.getByRole('link', { name: '书库' });
    expect(activeLink.getAttribute('aria-current')).toBe('page');

    await user.click(screen.getByRole('link', { name: '标签' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/tags');
    });

    await user.click(screen.getByRole('link', { name: '读者来信' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/feedback');
    });
    unmount();

    renderWithAppRouter(
      <AppShell activePath={null} title="页面不存在">
        <div>404</div>
      </AppShell>,
      '/unknown-path',
    );
    await screen.findByRole('link', { name: '概览' });
    for (const item of APP_NAV_ITEMS) {
      expect(
        screen.getByRole('link', { name: item.label }).getAttribute('aria-current'),
      ).toBeNull();
    }
  });

  it('顶栏固定输出白箱与主站外链并带安全 rel 属性', async () => {
    renderWithAppRouter(
      <AppShell activePath="/" mainSiteUrl="https://moelian.example" title="今日书房">
        <div>正文</div>
      </AppShell>,
    );

    const collaborationLink = await screen.findByRole('link', { name: '白箱' });
    expect(collaborationLink.getAttribute('href')).toBe(COLLABORATION_URL);
    expect(collaborationLink.getAttribute('target')).toBe('_blank');
    expect(collaborationLink.getAttribute('rel')).toBe('noopener noreferrer');

    const mainLink = screen.getByRole('link', { name: MAIN_SITE_LINK_RE });
    expect(mainLink.getAttribute('href')).toBe('https://moelian.example');
    expect(mainLink.getAttribute('target')).toBe('_blank');
    expect(mainLink.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('支持侧栏折叠记忆与真实生产插槽挂载', async () => {
    const user = userEvent.setup();

    renderWithAppRouter(
      <AppShell
        activePath="/"
        overlaySlot={<div data-testid="overlay-slot">全局上传抽屉</div>}
        renderMemberSlot={({ collapsed }) => (
          <div data-collapsed={String(collapsed)} data-testid="member-slot">
            编辑小莲
          </div>
        )}
        title="概览"
        uploadCapsuleSlot={<button type="button">上传胶囊</button>}
      >
        <div>正文</div>
      </AppShell>,
    );

    expect(await screen.findByTestId('member-slot')).toBeTruthy();
    expect(screen.getByTestId('overlay-slot')).toBeTruthy();
    expect(screen.getByRole('button', { name: '上传胶囊' })).toBeTruthy();

    const sidebar = screen.getByTestId('desktop-sidebar');
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');

    await user.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(sidebar.getAttribute('data-collapsed')).toBe('true');
    expect(useUiStore.getState().sidebarCollapsed).toBe(true);
    expect(screen.getByTestId('member-slot').getAttribute('data-collapsed')).toBe('true');

    await user.click(screen.getByRole('button', { name: '展开侧边栏' }));
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');
  });

  it('顶栏支持挂载开发态环境徽章插槽，未配置环境或 local 时不渲染徽章', async () => {
    vi.stubEnv('VITE_DEV_ENV_BADGE', 'sit');
    const { unmount } = renderWithAppRouter(
      <AppShell activePath="/" envBadgeSlot={<DevEnvBadge />} title="今日书房">
        <div>正文</div>
      </AppShell>,
    );

    const badge = await screen.findByTestId('dev-env-badge');
    expect(badge.textContent).toContain('SIT');
    unmount();

    vi.stubEnv('VITE_DEV_ENV_BADGE', 'local');
    renderWithAppRouter(
      <AppShell activePath="/" envBadgeSlot={<DevEnvBadge />} title="今日书房">
        <div>正文</div>
      </AppShell>,
    );
    await screen.findByRole('heading', { level: 1, name: '今日书房' });
    expect(screen.queryByTestId('dev-env-badge')).toBeNull();
  });

  it('顶栏支持挂载 breadcrumb 并在其与页面标题间渲染分隔符', async () => {
    renderWithAppRouter(
      <AppShell activePath="/works" breadcrumb={<a href="/works">藏书室</a>} title="冬日茶话会">
        <div>正文</div>
      </AppShell>,
    );

    expect(await screen.findByRole('link', { name: '藏书室' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '冬日茶话会' })).toBeTruthy();
  });

  it('主导航侧栏展开态支持拖拽调宽与双击复位，折叠态隐藏拖拽手柄且重展保留宽度', async () => {
    const user = userEvent.setup();
    renderWithAppRouter(
      <AppShell activePath="/" title="今日书房">
        <div>正文</div>
      </AppShell>,
    );

    const resizer = await screen.findByRole('separator', { name: '调整主导航侧栏宽度' });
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

  it('侧栏品牌标志展示小橙子图标，点击后导航回首页', async () => {
    const user = userEvent.setup();
    const { router } = renderWithAppRouter(
      <AppShell activePath="/feedback" title="读者来信">
        <div>来信正文</div>
      </AppShell>,
      '/feedback',
    );

    const brandLink = await screen.findByRole('link', { name: 'moelian studio，返回首页' });
    const brandIcon = brandLink.querySelector('img');
    expect(brandIcon?.getAttribute('src')).toBe('/favicon-96x96.png');

    await user.click(brandLink);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/');
    });
  });
});

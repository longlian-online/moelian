import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_NAV_ITEMS, AppShell, COLLABORATION_URL } from '@/app/AppShell';
import type { AppNavPath } from '@/app/AppShell';
import { useUiStore } from '@/stores/ui.store';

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
    useUiStore.setState({ sidebarCollapsed: false });
  });

  it('渲染 5 项一级导航、高亮当前项并响应导航切换', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn<(path: AppNavPath) => void>();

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

    await user.click(screen.getByRole('button', { name: '读者来信' }));
    expect(onNavigate).toHaveBeenCalledWith('/feedback');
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
});

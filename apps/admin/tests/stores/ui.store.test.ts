import { beforeEach, describe, expect, it } from 'vitest';

import { UI_STORAGE_KEY, useUiStore } from '@/stores/ui.store';

describe('useUiStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useUiStore.setState({ sidebarCollapsed: false, worksViewMode: 'gallery' });
  });

  it('默认展开侧栏并支持切换与显式设置', () => {
    expect(useUiStore.getState().sidebarCollapsed).toBe(false);

    useUiStore.getState().toggleSidebar();
    expect(useUiStore.getState().sidebarCollapsed).toBe(true);

    useUiStore.getState().setSidebarCollapsed(false);
    expect(useUiStore.getState().sidebarCollapsed).toBe(false);
  });

  it('默认书库视图为 gallery，支持切换至 table 并持久化至 localStorage', async () => {
    expect(useUiStore.getState().worksViewMode).toBe('gallery');

    useUiStore.getState().setWorksViewMode('table');
    expect(useUiStore.getState().worksViewMode).toBe('table');

    const raw = localStorage.getItem(UI_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '{}')).toMatchObject({
      state: { sidebarCollapsed: false, worksViewMode: 'table' },
    });

    useUiStore.setState({ worksViewMode: 'gallery' });
    localStorage.setItem(UI_STORAGE_KEY, raw ?? '');
    await useUiStore.persist.rehydrate();
    expect(useUiStore.getState().worksViewMode).toBe('table');
  });

  it('将 sidebarCollapsed 持久化至 localStorage 并兼容旧版无 worksViewMode 的持久化记录', async () => {
    useUiStore.getState().setSidebarCollapsed(true);

    const raw = localStorage.getItem(UI_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '{}')).toMatchObject({
      state: { sidebarCollapsed: true, worksViewMode: 'gallery' },
    });

    useUiStore.setState({ sidebarCollapsed: false, worksViewMode: 'gallery' });
    localStorage.setItem(
      UI_STORAGE_KEY,
      JSON.stringify({ state: { sidebarCollapsed: true }, version: 0 }),
    );
    await useUiStore.persist.rehydrate();
    expect(useUiStore.getState().sidebarCollapsed).toBe(true);
    expect(useUiStore.getState().worksViewMode).toBe('gallery');
  });
});

import { beforeEach, describe, expect, it } from 'vitest';

import { UI_STORAGE_KEY, useUiStore } from '@/stores/ui.store';

describe('useUiStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useUiStore.setState({ sidebarCollapsed: false });
  });

  it('默认展开侧栏并支持切换与显式设置', () => {
    expect(useUiStore.getState().sidebarCollapsed).toBe(false);

    useUiStore.getState().toggleSidebar();
    expect(useUiStore.getState().sidebarCollapsed).toBe(true);

    useUiStore.getState().setSidebarCollapsed(false);
    expect(useUiStore.getState().sidebarCollapsed).toBe(false);
  });

  it('将 sidebarCollapsed 持久化至 localStorage 并可重新水合', async () => {
    useUiStore.getState().setSidebarCollapsed(true);

    const raw = localStorage.getItem(UI_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '{}')).toMatchObject({
      state: { sidebarCollapsed: true },
    });

    useUiStore.setState({ sidebarCollapsed: false });
    localStorage.setItem(UI_STORAGE_KEY, raw ?? '');
    await useUiStore.persist.rehydrate();
    expect(useUiStore.getState().sidebarCollapsed).toBe(true);
  });
});

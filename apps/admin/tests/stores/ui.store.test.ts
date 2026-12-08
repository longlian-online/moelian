import { beforeEach, describe, expect, it } from 'vitest';

import {
  APP_SIDEBAR_DEFAULT_WIDTH,
  APP_SIDEBAR_MAX_WIDTH,
  APP_SIDEBAR_MIN_WIDTH,
  STAGING_SIDEBAR_DEFAULT_WIDTH,
  STAGING_SIDEBAR_MAX_WIDTH,
  STAGING_SIDEBAR_MIN_WIDTH,
  UI_STORAGE_KEY,
  useUiStore,
} from '@/stores/ui.store';

describe('useUiStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useUiStore.setState({
      sidebarCollapsed: false,
      sidebarWidth: APP_SIDEBAR_DEFAULT_WIDTH,
      worksViewMode: 'gallery',
      novelEditorMode: 'paper',
      stagingSidebarWidth: STAGING_SIDEBAR_DEFAULT_WIDTH,
    });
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
      state: {
        sidebarCollapsed: false,
        sidebarWidth: APP_SIDEBAR_DEFAULT_WIDTH,
        worksViewMode: 'table',
        novelEditorMode: 'paper',
        stagingSidebarWidth: STAGING_SIDEBAR_DEFAULT_WIDTH,
      },
    });

    useUiStore.setState({ worksViewMode: 'gallery' });
    localStorage.setItem(UI_STORAGE_KEY, raw ?? '');
    await useUiStore.persist.rehydrate();
    expect(useUiStore.getState().worksViewMode).toBe('table');
  });

  it('默认小说编辑模式为 paper，支持切换至 blocks 并持久化至 localStorage', async () => {
    expect(useUiStore.getState().novelEditorMode).toBe('paper');

    useUiStore.getState().setNovelEditorMode('blocks');
    expect(useUiStore.getState().novelEditorMode).toBe('blocks');

    const raw = localStorage.getItem(UI_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '{}')).toMatchObject({
      state: {
        sidebarCollapsed: false,
        sidebarWidth: APP_SIDEBAR_DEFAULT_WIDTH,
        worksViewMode: 'gallery',
        novelEditorMode: 'blocks',
        stagingSidebarWidth: STAGING_SIDEBAR_DEFAULT_WIDTH,
      },
    });

    useUiStore.setState({ novelEditorMode: 'paper' });
    localStorage.setItem(UI_STORAGE_KEY, raw ?? '');
    await useUiStore.persist.rehydrate();
    expect(useUiStore.getState().novelEditorMode).toBe('blocks');
  });

  it('将主导航与收稿侧栏宽度持久化至 localStorage 并对越界与非法值做夹紧与兜底', async () => {
    expect(useUiStore.getState().sidebarWidth).toBe(APP_SIDEBAR_DEFAULT_WIDTH);
    expect(useUiStore.getState().stagingSidebarWidth).toBe(STAGING_SIDEBAR_DEFAULT_WIDTH);

    useUiStore.getState().setSidebarWidth(268.6);
    expect(useUiStore.getState().sidebarWidth).toBe(269);

    useUiStore.getState().setStagingSidebarWidth(442.4);
    expect(useUiStore.getState().stagingSidebarWidth).toBe(442);

    const raw = localStorage.getItem(UI_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '{}')).toMatchObject({
      state: { sidebarWidth: 269, stagingSidebarWidth: 442 },
    });

    useUiStore.getState().setSidebarWidth(100);
    expect(useUiStore.getState().sidebarWidth).toBe(APP_SIDEBAR_MIN_WIDTH);

    useUiStore.getState().setSidebarWidth(500);
    expect(useUiStore.getState().sidebarWidth).toBe(APP_SIDEBAR_MAX_WIDTH);

    useUiStore.getState().setSidebarWidth(Number.NaN);
    expect(useUiStore.getState().sidebarWidth).toBe(APP_SIDEBAR_DEFAULT_WIDTH);

    useUiStore.getState().setStagingSidebarWidth(100);
    expect(useUiStore.getState().stagingSidebarWidth).toBe(STAGING_SIDEBAR_MIN_WIDTH);

    useUiStore.getState().setStagingSidebarWidth(999);
    expect(useUiStore.getState().stagingSidebarWidth).toBe(STAGING_SIDEBAR_MAX_WIDTH);

    useUiStore.getState().setStagingSidebarWidth(Number.NaN);
    expect(useUiStore.getState().stagingSidebarWidth).toBe(STAGING_SIDEBAR_DEFAULT_WIDTH);

    localStorage.setItem(
      UI_STORAGE_KEY,
      JSON.stringify({ state: { sidebarWidth: 50, stagingSidebarWidth: 9999 }, version: 0 }),
    );
    await useUiStore.persist.rehydrate();
    expect(useUiStore.getState().sidebarWidth).toBe(APP_SIDEBAR_MIN_WIDTH);
    expect(useUiStore.getState().stagingSidebarWidth).toBe(STAGING_SIDEBAR_MAX_WIDTH);
  });

  it('将 sidebarCollapsed 持久化至 localStorage 并兼容旧版缺失新字段的持久化记录', async () => {
    useUiStore.getState().setSidebarCollapsed(true);

    const raw = localStorage.getItem(UI_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '{}')).toMatchObject({
      state: {
        sidebarCollapsed: true,
        sidebarWidth: APP_SIDEBAR_DEFAULT_WIDTH,
        worksViewMode: 'gallery',
        novelEditorMode: 'paper',
        stagingSidebarWidth: STAGING_SIDEBAR_DEFAULT_WIDTH,
      },
    });

    useUiStore.setState({
      sidebarCollapsed: false,
      sidebarWidth: APP_SIDEBAR_DEFAULT_WIDTH,
      worksViewMode: 'gallery',
      novelEditorMode: 'paper',
      stagingSidebarWidth: STAGING_SIDEBAR_DEFAULT_WIDTH,
    });
    localStorage.setItem(
      UI_STORAGE_KEY,
      JSON.stringify({ state: { sidebarCollapsed: true }, version: 0 }),
    );
    await useUiStore.persist.rehydrate();
    expect(useUiStore.getState().sidebarCollapsed).toBe(true);
    expect(useUiStore.getState().sidebarWidth).toBe(APP_SIDEBAR_DEFAULT_WIDTH);
    expect(useUiStore.getState().worksViewMode).toBe('gallery');
    expect(useUiStore.getState().novelEditorMode).toBe('paper');
    expect(useUiStore.getState().stagingSidebarWidth).toBe(STAGING_SIDEBAR_DEFAULT_WIDTH);
  });
});

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export const UI_STORAGE_KEY = 'moelian:admin:ui';

export const APP_SIDEBAR_DEFAULT_WIDTH = 220;
export const APP_SIDEBAR_MIN_WIDTH = 180;
export const APP_SIDEBAR_MAX_WIDTH = 320;

export type WorksViewMode = 'gallery' | 'table';
export type NovelEditorMode = 'paper' | 'blocks';

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const normalizeBoundedWidth = (
  width: unknown,
  fallback: number,
  min: number,
  max: number,
): number => {
  if (typeof width !== 'number' || !Number.isFinite(width)) {
    return fallback;
  }
  return Math.round(Math.min(max, Math.max(min, width)));
};

export interface UiState {
  readonly sidebarCollapsed: boolean;
  readonly sidebarWidth: number;
  readonly worksViewMode: WorksViewMode;
  readonly novelEditorMode: NovelEditorMode;
  readonly toggleSidebar: () => void;
  readonly setSidebarCollapsed: (collapsed: boolean) => void;
  readonly setSidebarWidth: (width: number) => void;
  readonly setWorksViewMode: (mode: WorksViewMode) => void;
  readonly setNovelEditorMode: (mode: NovelEditorMode) => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      sidebarWidth: APP_SIDEBAR_DEFAULT_WIDTH,
      worksViewMode: 'gallery',
      novelEditorMode: 'paper',
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      setSidebarWidth: (width) =>
        set({
          sidebarWidth: normalizeBoundedWidth(
            width,
            APP_SIDEBAR_DEFAULT_WIDTH,
            APP_SIDEBAR_MIN_WIDTH,
            APP_SIDEBAR_MAX_WIDTH,
          ),
        }),
      setWorksViewMode: (mode) => set({ worksViewMode: mode }),
      setNovelEditorMode: (mode) => set({ novelEditorMode: mode }),
    }),
    {
      name: UI_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        sidebarWidth: state.sidebarWidth,
        worksViewMode: state.worksViewMode,
        novelEditorMode: state.novelEditorMode,
      }),
      merge: (persistedState, currentState) => {
        if (!isPlainRecord(persistedState)) {
          return currentState;
        }
        return {
          ...currentState,
          sidebarCollapsed:
            typeof persistedState.sidebarCollapsed === 'boolean'
              ? persistedState.sidebarCollapsed
              : currentState.sidebarCollapsed,
          sidebarWidth:
            persistedState.sidebarWidth !== undefined
              ? normalizeBoundedWidth(
                  persistedState.sidebarWidth,
                  APP_SIDEBAR_DEFAULT_WIDTH,
                  APP_SIDEBAR_MIN_WIDTH,
                  APP_SIDEBAR_MAX_WIDTH,
                )
              : currentState.sidebarWidth,
          worksViewMode:
            persistedState.worksViewMode === 'gallery' || persistedState.worksViewMode === 'table'
              ? persistedState.worksViewMode
              : currentState.worksViewMode,
          novelEditorMode:
            persistedState.novelEditorMode === 'paper' ||
            persistedState.novelEditorMode === 'blocks'
              ? persistedState.novelEditorMode
              : currentState.novelEditorMode,
        };
      },
    },
  ),
);

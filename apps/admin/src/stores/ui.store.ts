import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export const UI_STORAGE_KEY = 'moelian:admin:ui';

export type WorksViewMode = 'gallery' | 'table';
export type NovelEditorMode = 'paper' | 'blocks';

export interface UiState {
  readonly sidebarCollapsed: boolean;
  readonly worksViewMode: WorksViewMode;
  readonly novelEditorMode: NovelEditorMode;
  readonly toggleSidebar: () => void;
  readonly setSidebarCollapsed: (collapsed: boolean) => void;
  readonly setWorksViewMode: (mode: WorksViewMode) => void;
  readonly setNovelEditorMode: (mode: NovelEditorMode) => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      worksViewMode: 'gallery',
      novelEditorMode: 'paper',
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      setWorksViewMode: (mode) => set({ worksViewMode: mode }),
      setNovelEditorMode: (mode) => set({ novelEditorMode: mode }),
    }),
    {
      name: UI_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        worksViewMode: state.worksViewMode,
        novelEditorMode: state.novelEditorMode,
      }),
    },
  ),
);

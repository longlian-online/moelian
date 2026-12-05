import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export const UI_STORAGE_KEY = 'moelian:admin:ui';

export type WorksViewMode = 'gallery' | 'table';

export interface UiState {
  readonly sidebarCollapsed: boolean;
  readonly worksViewMode: WorksViewMode;
  readonly toggleSidebar: () => void;
  readonly setSidebarCollapsed: (collapsed: boolean) => void;
  readonly setWorksViewMode: (mode: WorksViewMode) => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      worksViewMode: 'gallery',
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      setWorksViewMode: (mode) => set({ worksViewMode: mode }),
    }),
    {
      name: UI_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        worksViewMode: state.worksViewMode,
      }),
    },
  ),
);

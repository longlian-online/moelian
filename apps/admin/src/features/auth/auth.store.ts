import { create } from 'zustand';

import type { AuthAdmin } from '@moelian/contracts/auth';

export type AuthStatus = 'unknown' | 'authenticated' | 'unauthenticated';

export interface AuthState {
  readonly authStatus: AuthStatus;
  readonly accessToken: string | null;
  readonly admin: AuthAdmin | null;
  readonly setSession: (accessToken: string, admin: AuthAdmin) => void;
  readonly updateAdmin: (admin: AuthAdmin) => void;
  readonly clearSession: (nextStatus?: Exclude<AuthStatus, 'authenticated'>) => void;
  readonly reset: () => void;
}

const INITIAL_AUTH_SNAPSHOT = {
  authStatus: 'unknown' as const,
  accessToken: null,
  admin: null,
};

// 纯内存认证 Store，严禁接入 persist 或写入 Web Storage。
export const useAuthStore = create<AuthState>()((set) => ({
  ...INITIAL_AUTH_SNAPSHOT,
  setSession: (accessToken, admin) =>
    set({
      authStatus: 'authenticated',
      accessToken,
      admin,
    }),
  updateAdmin: (admin) =>
    set((state) => (state.authStatus === 'authenticated' ? { admin } : state)),
  clearSession: (nextStatus = 'unauthenticated') =>
    set({
      authStatus: nextStatus,
      accessToken: null,
      admin: null,
    }),
  reset: () => set({ ...INITIAL_AUTH_SNAPSHOT }),
}));

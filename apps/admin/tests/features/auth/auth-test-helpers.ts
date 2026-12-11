import { vi } from 'vitest';

import type { AuthChannel, AuthLogoutReason } from '@/features/auth/auth-channel';
import {
  clearLoginDisabledSession,
  configureAuthRuntime,
  invalidateSession,
  refreshSession,
} from '@/features/auth/auth-refresh';
import type { AuthRuntimeHandlers } from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { configureOrpcAuth } from '@/lib/orpc/client';
import type { AuthAdmin, AuthTokenResponse } from '@moelian/contracts/auth';
import { APP_ERRORS, ERROR_STATUS_MAP } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

export const MOCK_ADMIN: AuthAdmin = {
  id: 1,
  username: 'studio_admin',
  nickname: '编辑小莲',
  avatarUrl: 'https://cdn.moelian.test/avatar-1.webp',
};

export const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

export const orpcErrorResponse = (code: AppErrorCode, options?: { defined?: boolean }): Response =>
  jsonResponse(
    {
      defined: options?.defined ?? true,
      code,
      message: APP_ERRORS[code].message,
      data: undefined,
    },
    ERROR_STATUS_MAP[code],
  );

const createNoopChannel = (options?: { supported?: boolean }) => {
  const postSession = vi.fn<(accessToken: string, admin: AuthAdmin) => void>();
  const postProfile = vi.fn<(admin: AuthAdmin) => void>();
  const postLogout = vi.fn<(reason: AuthLogoutReason) => void>();

  const channel: AuthChannel = {
    tabId: 'test-tab',
    supported: options?.supported ?? false,
    postSession,
    postProfile,
    postLogout,
    subscribe: () => () => undefined,
    close: () => undefined,
  };

  return { channel, postSession, postProfile, postLogout };
};

export const setupTestAuthRuntime = (overrides?: Partial<AuthRuntimeHandlers>) => {
  const noop = createNoopChannel();
  const executeRefresh = overrides?.executeRefresh ?? vi.fn<() => Promise<AuthTokenResponse>>();
  const executeLogout =
    overrides?.executeLogout ?? vi.fn<() => Promise<void>>().mockResolvedValue();
  const clearQueryCache = overrides?.clearQueryCache ?? vi.fn<() => void>();
  const navigateToLogin =
    overrides?.navigateToLogin ?? vi.fn<(options: { preserveRedirect: boolean }) => void>();
  const navigateAfterPeerLogin = overrides?.navigateAfterPeerLogin ?? vi.fn<() => void>();
  const notify = overrides?.notify ?? vi.fn<(reason: AuthLogoutReason) => void>();

  configureOrpcAuth({
    getAccessToken: () => useAuthStore.getState().accessToken,
    isUnauthenticated: () => useAuthStore.getState().authStatus === 'unauthenticated',
    refreshSession,
    invalidateSession,
    clearLoginDisabledState: clearLoginDisabledSession,
  });

  configureAuthRuntime({
    executeRefresh,
    executeLogout,
    clearQueryCache,
    navigateToLogin,
    navigateAfterPeerLogin,
    notify,
    channel: overrides?.channel ?? noop.channel,
    broadcastFlushMs: overrides?.broadcastFlushMs ?? 0,
  });

  return {
    executeRefresh,
    executeLogout,
    clearQueryCache,
    navigateToLogin,
    navigateAfterPeerLogin,
    notify,
    noopChannel: noop,
  };
};

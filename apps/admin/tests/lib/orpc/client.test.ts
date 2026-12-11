import { createORPCErrorFromJson, isDefinedError, safe } from '@orpc/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  invalidateSession,
  refreshSession,
  resetAuthRefreshRuntimeForTests,
} from '@/features/auth/auth-refresh';
import type { InvalidateSessionOptions, RefreshSessionOptions } from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import {
  AUTH_REFRESH_EXEMPT_PROCEDURES,
  configureOrpcAuth,
  createAdminOrpcFetch,
  isSessionInvalidatedError,
  orpcClient,
  resetOrpcAuthForTests,
} from '@/lib/orpc/client';
import { queryClient } from '@/lib/query-client';
import type { AuthTokenResponse } from '@moelian/contracts/auth';
import { ERROR_STATUS_MAP } from '@moelian/contracts/errors';

import {
  jsonResponse,
  MOCK_ADMIN,
  orpcErrorResponse,
  setupTestAuthRuntime,
} from '../../features/auth/auth-test-helpers';

const resolveRequestUrl = (input: Parameters<typeof fetch>[0]): string => {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
};

describe('orpc production interceptor', () => {
  beforeEach(() => {
    resetOrpcAuthForTests();
    resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().reset();
    queryClient.clear();
  });

  afterEach(() => {
    resetOrpcAuthForTests();
    resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().reset();
    queryClient.clear();
    vi.unstubAllGlobals();
  });

  it('未注入 auth adapter 时采用安全匿名默认态，且仅 ADMIN_DISABLED 被判为会话失效', async () => {
    let observedAuth: string | null = 'unset';
    const mockFetch = vi.fn<typeof fetch>(async (_input, init) => {
      observedAuth = new Headers(init?.headers).get('authorization');
      return orpcErrorResponse('UNAUTHORIZED');
    });
    vi.stubGlobal('fetch', mockFetch);

    const { error } = await safe(orpcClient.auth.me());

    expect(observedAuth).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(isSessionInvalidatedError(error)).toBe(false);
    expect(
      isSessionInvalidatedError(
        createORPCErrorFromJson({
          defined: true,
          code: 'ADMIN_DISABLED',
          message: '账号已停用',
          data: undefined,
        }),
      ),
    ).toBe(true);

    configureOrpcAuth({
      getAccessToken: () => null,
      isUnauthenticated: () => true,
      refreshSession: () => Promise.resolve(null),
      invalidateSession: () => undefined,
      clearLoginDisabledState: () => undefined,
    });
    expect(isSessionInvalidatedError(error)).toBe(true);
  });

  it('全量透传 credentials: include，且豁免端点不附带旧 Authorization 头', async () => {
    setupTestAuthRuntime();
    useAuthStore.getState().setSession('stale-access-token', MOCK_ADMIN);

    const observed: Array<{
      url: string;
      credentials: RequestCredentials | undefined;
      authorization: string | null;
    }> = [];

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = resolveRequestUrl(input);
      observed.push({
        url,
        credentials: init?.credentials,
        authorization: new Headers(init?.headers).get('authorization'),
      });
      if (url.endsWith('/auth/logout')) {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/auth/me')) {
        return jsonResponse(MOCK_ADMIN);
      }
      return jsonResponse({ accessToken: 'new-token', admin: MOCK_ADMIN });
    });
    vi.stubGlobal('fetch', mockFetch);

    await orpcClient.auth.login({ body: { username: 'studio_admin', password: 'Password1' } });
    await orpcClient.auth.refresh();
    await orpcClient.auth.logout();
    await orpcClient.auth.me();

    expect(AUTH_REFRESH_EXEMPT_PROCEDURES).toEqual(
      new Set(['auth.login', 'auth.refresh', 'auth.logout']),
    );
    expect(observed).toEqual([
      { url: '/api/auth/login', credentials: 'include', authorization: null },
      { url: '/api/auth/refresh', credentials: 'include', authorization: null },
      { url: '/api/auth/logout', credentials: 'include', authorization: null },
      { url: '/api/auth/me', credentials: 'include', authorization: 'Bearer stale-access-token' },
    ]);
  });

  it.each([
    ['auth.login', ['auth', 'login'], '/api/auth/login', 'INVALID_CREDENTIALS'] as const,
    ['auth.refresh', ['auth', 'refresh'], '/api/auth/refresh', 'UNAUTHORIZED'] as const,
    ['auth.logout', ['auth', 'logout'], '/api/auth/logout', 'UNAUTHORIZED'] as const,
  ])('豁免端点 %s 返回 401 时绝不触发 refreshSession', async (_name, path, url, code) => {
    const refreshMock = vi.fn<(options?: RefreshSessionOptions) => Promise<string | null>>();
    const invalidateMock = vi.fn<(options: InvalidateSessionOptions) => void>();
    const wrappedFetch = createAdminOrpcFetch({
      baseFetch: vi.fn<typeof fetch>(async () => orpcErrorResponse(code)),
      refreshSession: refreshMock,
      invalidateSession: invalidateMock,
      clearLoginDisabledState: vi.fn<() => void>(),
    });

    const response = await wrappedFetch(url, { method: 'POST' }, {}, path);

    expect(response.status).toBe(ERROR_STATUS_MAP.UNAUTHORIZED);
    expect(refreshMock).not.toHaveBeenCalled();
    expect(invalidateMock).not.toHaveBeenCalled();
  });

  it('auth.refresh 返回 403 ADMIN_DISABLED 由 refreshSession 锁内单一出口处理，orpc 拦截器不抢先清态', async () => {
    const invalidateMock = vi.fn<(options: InvalidateSessionOptions) => void>();
    const wrappedFetch = createAdminOrpcFetch({
      baseFetch: vi.fn<typeof fetch>(async () => orpcErrorResponse('ADMIN_DISABLED')),
      refreshSession: vi.fn<(options?: RefreshSessionOptions) => Promise<string | null>>(),
      invalidateSession: invalidateMock,
      clearLoginDisabledState: vi.fn<() => void>(),
    });

    const response = await wrappedFetch('/api/auth/refresh', { method: 'POST' }, {}, [
      'auth',
      'refresh',
    ]);

    expect(response.status).toBe(ERROR_STATUS_MAP.FORBIDDEN);
    expect(invalidateMock).not.toHaveBeenCalled();
  });

  it('PATCH /auth/password 返回 400 CURRENT_PASSWORD_INVALID 不触发续期、保活登录态且可被 isDefinedError 窄化', async () => {
    useAuthStore.getState().setSession('active-token', MOCK_ADMIN);
    const runtime = setupTestAuthRuntime();

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => orpcErrorResponse('CURRENT_PASSWORD_INVALID')),
    );

    const { error } = await safe(
      orpcClient.auth.changePassword({
        body: { currentPassword: 'WrongPassword1', newPassword: 'NewPassword1' },
      }),
    );

    expect(isDefinedError(error)).toBe(true);
    expect(isDefinedError(error) ? error.code : null).toBe('CURRENT_PASSWORD_INVALID');
    expect(runtime.executeRefresh).not.toHaveBeenCalled();
    expect(runtime.notify).not.toHaveBeenCalled();
    expect(useAuthStore.getState().authStatus).toBe('authenticated');
    expect(useAuthStore.getState().accessToken).toBe('active-token');
  });

  it('受保护接口返回 403 ADMIN_DISABLED 立即清态、清 Query、广播、提示并保留原流供调用方解码', async () => {
    useAuthStore.getState().setSession('active-token', MOCK_ADMIN);
    queryClient.setQueryData(['probe'], { ok: true });

    const runtime = setupTestAuthRuntime({
      clearQueryCache: vi.fn<() => void>(() => queryClient.clear()),
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => orpcErrorResponse('ADMIN_DISABLED')),
    );

    const { error } = await safe(orpcClient.auth.me());

    expect(isDefinedError(error)).toBe(true);
    expect(isDefinedError(error) ? error.code : null).toBe('ADMIN_DISABLED');
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(runtime.clearQueryCache).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(['probe'])).toBeUndefined();
    expect(runtime.noopChannel.postLogout).toHaveBeenCalledWith('disabled');
    expect(runtime.notify).toHaveBeenCalledWith('disabled');
    expect(runtime.navigateToLogin).toHaveBeenCalledWith({ preserveRedirect: false });
  });

  it('auth.login 返回 403 ADMIN_DISABLED 经协调器清理内存态与配置缓存，不发登出广播与重复跳转', async () => {
    const runtime = setupTestAuthRuntime();

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => orpcErrorResponse('ADMIN_DISABLED')),
    );

    const { error } = await safe(
      orpcClient.auth.login({ body: { username: 'disabled_admin', password: 'Password1' } }),
    );

    expect(isDefinedError(error)).toBe(true);
    expect(isDefinedError(error) ? error.code : null).toBe('ADMIN_DISABLED');
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(runtime.clearQueryCache).toHaveBeenCalledTimes(1);
    expect(runtime.noopChannel.postLogout).not.toHaveBeenCalled();
    expect(runtime.notify).not.toHaveBeenCalled();
    expect(runtime.navigateToLogin).not.toHaveBeenCalled();
  });

  it('非禁用类 403（如 ADMIN_SELF_ACTION_FORBIDDEN）原样透传且保持登录态', async () => {
    useAuthStore.getState().setSession('active-token', MOCK_ADMIN);
    const runtime = setupTestAuthRuntime();

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => orpcErrorResponse('ADMIN_SELF_ACTION_FORBIDDEN')),
    );

    const { error } = await safe(
      orpcClient.admin.admins.updateStatus({
        params: { id: 1 },
        body: { status: 'Disabled' },
      }),
    );

    expect(isDefinedError(error)).toBe(true);
    expect(isDefinedError(error) ? error.code : null).toBe('ADMIN_SELF_ACTION_FORBIDDEN');
    expect(useAuthStore.getState().authStatus).toBe('authenticated');
    expect(useAuthStore.getState().accessToken).toBe('active-token');
    expect(runtime.notify).not.toHaveBeenCalled();
    expect(runtime.navigateToLogin).not.toHaveBeenCalled();
  });

  it('受保护接口并发三路 401 合并单飞续期 1 次并以新 Bearer 重放成功', async () => {
    useAuthStore.getState().setSession('expired-token', MOCK_ADMIN);
    let refreshCount = 0;

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = resolveRequestUrl(input);
      if (url === '/api/auth/refresh') {
        refreshCount += 1;
        await Promise.resolve();
        return jsonResponse({ accessToken: 'fresh-token-2', admin: MOCK_ADMIN });
      }

      const authHeader = new Headers(init?.headers).get('authorization');
      if (authHeader === 'Bearer fresh-token-2') {
        return jsonResponse(MOCK_ADMIN);
      }
      return orpcErrorResponse('UNAUTHORIZED');
    });
    vi.stubGlobal('fetch', mockFetch);

    setupTestAuthRuntime({
      executeRefresh: () => orpcClient.auth.refresh(),
      executeLogout: () => orpcClient.auth.logout(),
      clearQueryCache: () => queryClient.clear(),
    });

    const results = await Promise.all([
      orpcClient.auth.me(),
      orpcClient.auth.me(),
      orpcClient.auth.me(),
    ]);

    expect(refreshCount).toBe(1);
    expect(results).toEqual([MOCK_ADMIN, MOCK_ADMIN, MOCK_ADMIN]);
    expect(useAuthStore.getState().accessToken).toBe('fresh-token-2');
  });

  it('重放后二次 401 立即触发 expired 强制登出，绝不发起第三次请求', async () => {
    useAuthStore.getState().setSession('expired-token', MOCK_ADMIN);
    const baseFetch = vi.fn<typeof fetch>(async () => orpcErrorResponse('UNAUTHORIZED'));
    const refreshMock = vi
      .fn<(options?: RefreshSessionOptions) => Promise<string | null>>()
      .mockResolvedValue('still-rejected-token');
    const invalidateMock = vi.fn<(options: InvalidateSessionOptions) => void>();

    const wrappedFetch = createAdminOrpcFetch({
      baseFetch,
      refreshSession: refreshMock,
      invalidateSession: invalidateMock,
      clearLoginDisabledState: vi.fn<() => void>(),
    });

    const response = await wrappedFetch(
      '/api/auth/me',
      { method: 'GET', headers: { Authorization: 'Bearer expired-token' } },
      {},
      ['auth', 'me'],
    );

    expect(response.status).toBe(ERROR_STATUS_MAP.UNAUTHORIZED);
    expect(refreshMock).toHaveBeenCalledWith({ failedToken: 'expired-token' });
    expect(baseFetch).toHaveBeenCalledTimes(2);
    expect(invalidateMock).toHaveBeenCalledTimes(1);
    expect(invalidateMock).toHaveBeenCalledWith({ reason: 'expired', broadcast: true });
  });

  it('重放返回 403 ADMIN_DISABLED 时同样触发全局禁用清态', async () => {
    useAuthStore.getState().setSession('expired-token', MOCK_ADMIN);
    let callIndex = 0;
    const baseFetch = vi.fn<typeof fetch>(async () => {
      callIndex += 1;
      return callIndex === 1
        ? orpcErrorResponse('UNAUTHORIZED')
        : orpcErrorResponse('ADMIN_DISABLED');
    });

    const runtime = setupTestAuthRuntime({
      executeRefresh: vi.fn<() => Promise<AuthTokenResponse>>().mockResolvedValue({
        accessToken: 'fresh-token',
        admin: MOCK_ADMIN,
      }),
    });

    const wrappedFetch = createAdminOrpcFetch({
      baseFetch,
      refreshSession,
      invalidateSession,
      clearLoginDisabledState: vi.fn<() => void>(),
    });

    const response = await wrappedFetch(
      '/api/auth/me',
      { method: 'GET', headers: { Authorization: 'Bearer expired-token' } },
      {},
      ['auth', 'me'],
    );

    expect(response.status).toBe(ERROR_STATUS_MAP.FORBIDDEN);
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(runtime.notify).toHaveBeenCalledWith('disabled');
  });
});

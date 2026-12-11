import { createORPCErrorFromJson } from '@orpc/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthChannel, AuthChannelMessage } from '@/features/auth/auth-channel';
import {
  AUTH_REFRESH_LOCK_NAME,
  invalidateSession,
  logoutSession,
  refreshSession,
  resetAuthRefreshRuntimeForTests,
  startAuthSync,
} from '@/features/auth/auth-refresh';
import type { AuthRuntimeHandlers } from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { orpcClient, resetOrpcAuthForTests } from '@/lib/orpc/client';
import type { AuthTokenResponse } from '@moelian/contracts/auth';

import { MOCK_ADMIN, orpcErrorResponse, setupTestAuthRuntime } from './auth-test-helpers';

interface FakeChannelHarness {
  channel: AuthChannel;
  posted: Array<AuthChannelMessage>;
  emitFromPeer: (message: AuthChannelMessage) => void;
}

const createFakeChannel = (supported = true): FakeChannelHarness => {
  const listeners = new Set<(message: AuthChannelMessage) => void>();
  const posted: Array<AuthChannelMessage> = [];
  const tabId = 'local-tab';

  const channel: AuthChannel = {
    tabId,
    supported,
    postSession: (accessToken, admin) => {
      posted.push({ type: 'session', accessToken, admin, senderId: tabId, sentAt: Date.now() });
    },
    postProfile: (admin) => {
      posted.push({ type: 'profile', admin, senderId: tabId, sentAt: Date.now() });
    },
    postLogout: (reason) => {
      posted.push({ type: 'logout', reason, senderId: tabId, sentAt: Date.now() });
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close: () => {
      listeners.clear();
    },
  };

  return {
    channel,
    posted,
    emitFromPeer: (message) => {
      for (const listener of listeners) {
        listener(message);
      }
    },
  };
};

const setupRefreshRuntime = (overrides?: Partial<AuthRuntimeHandlers>) => {
  const fakeChannel = createFakeChannel();
  const runtime = setupTestAuthRuntime({
    channel: fakeChannel.channel,
    ...overrides,
  });
  return { ...runtime, fakeChannel };
};

describe('auth-refresh', () => {
  beforeEach(() => {
    resetOrpcAuthForTests();
    resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().reset();
  });

  afterEach(() => {
    resetOrpcAuthForTests();
    resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().reset();
    vi.unstubAllGlobals();
  });

  it('单 Tab 三路并发 refreshSession 仅调用 1 次 executeRefresh 并广播新会话', async () => {
    let resolveRefresh: ((value: AuthTokenResponse) => void) | undefined;
    const runtime = setupRefreshRuntime({
      executeRefresh: vi.fn<() => Promise<AuthTokenResponse>>(
        () =>
          new Promise<AuthTokenResponse>((resolve) => {
            resolveRefresh = resolve;
          }),
      ),
    });

    useAuthStore.getState().setSession('expired-token', MOCK_ADMIN);

    const p1 = refreshSession({ failedToken: 'expired-token' });
    const p2 = refreshSession({ failedToken: 'expired-token' });
    const p3 = refreshSession({ failedToken: 'expired-token' });

    resolveRefresh?.({ accessToken: 'fresh-token', admin: MOCK_ADMIN });
    const tokens = await Promise.all([p1, p2, p3]);

    expect(tokens).toEqual(['fresh-token', 'fresh-token', 'fresh-token']);
    expect(runtime.executeRefresh).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().accessToken).toBe('fresh-token');
    expect(runtime.fakeChannel.posted).toEqual([
      expect.objectContaining({
        type: 'session',
        accessToken: 'fresh-token',
        admin: MOCK_ADMIN,
      }),
    ]);
  });

  it('跨 Tab navigator.locks 串行排队时，锁内检测到兄弟 Tab 广播的新令牌直接跳过二次刷新', async () => {
    const runtime = setupRefreshRuntime();
    startAuthSync();
    useAuthStore.getState().setSession('stale-token', MOCK_ADMIN);

    const requestLock = vi.fn<
      (
        name: string,
        options: LockOptions,
        callback: (lock: Lock | null) => Promise<unknown>,
      ) => Promise<unknown>
    >(async (name, options, callback) => {
      expect(name).toBe(AUTH_REFRESH_LOCK_NAME);
      expect(options.mode).toBe('exclusive');
      // 模拟 Tab B 等待锁期间，Tab A 已完成刷新并通过 BroadcastChannel 同步新令牌。
      runtime.fakeChannel.emitFromPeer({
        type: 'session',
        accessToken: 'peer-fresh-token',
        admin: { ...MOCK_ADMIN, nickname: '兄弟页更新' },
        senderId: 'tab-peer',
        sentAt: Date.now(),
      });
      return callback(null);
    });
    vi.stubGlobal('navigator', { locks: { request: requestLock } });

    const token = await refreshSession({ failedToken: 'stale-token' });

    expect(token).toBe('peer-fresh-token');
    expect(requestLock).toHaveBeenCalledTimes(1);
    expect(runtime.executeRefresh).not.toHaveBeenCalled();
    expect(useAuthStore.getState().admin?.nickname).toBe('兄弟页更新');
    expect(runtime.navigateAfterPeerLogin).toHaveBeenCalledTimes(1);
  });

  it('等待跨 Tab 锁期间兄弟 Tab 广播 logout，进锁后放弃刷新直接返回 null', async () => {
    const runtime = setupRefreshRuntime();
    startAuthSync();
    useAuthStore.getState().setSession('stale-token', MOCK_ADMIN);

    const requestLock = vi.fn<
      (
        name: string,
        options: LockOptions,
        callback: (lock: Lock | null) => Promise<unknown>,
      ) => Promise<unknown>
    >(async (_name, _options, callback) => {
      runtime.fakeChannel.emitFromPeer({
        type: 'logout',
        reason: 'manual',
        senderId: 'tab-peer',
        sentAt: Date.now(),
      });
      return callback(null);
    });
    vi.stubGlobal('navigator', { locks: { request: requestLock } });

    const token = await refreshSession({ failedToken: 'stale-token' });

    expect(token).toBeNull();
    expect(runtime.executeRefresh).not.toHaveBeenCalled();
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(runtime.notify).toHaveBeenCalledWith('manual');
    expect(runtime.navigateToLogin).toHaveBeenCalledWith({ preserveRedirect: false });
  });

  it('串联真实 orpcClient.auth.refresh() 遇 403 ADMIN_DISABLED 时，单出口清态并在锁内保锁等待 broadcastFlushMs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => orpcErrorResponse('ADMIN_DISABLED')),
    );

    let lockHoldMs = 0;
    const requestLock = vi.fn<
      (
        name: string,
        options: LockOptions,
        callback: (lock: Lock | null) => Promise<unknown>,
      ) => Promise<unknown>
    >(async (_name, _options, callback) => {
      const started = performance.now();
      const result = await callback(null);
      lockHoldMs = performance.now() - started;
      return result;
    });
    vi.stubGlobal('navigator', { locks: { request: requestLock } });

    const runtime = setupRefreshRuntime({
      executeRefresh: () => orpcClient.auth.refresh(),
      broadcastFlushMs: 20,
    });
    useAuthStore.getState().setSession('token-1', MOCK_ADMIN);

    const token = await refreshSession({ failedToken: 'token-1' });

    expect(token).toBeNull();
    expect(lockHoldMs).toBeGreaterThanOrEqual(15);
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(runtime.clearQueryCache).toHaveBeenCalledTimes(1);
    expect(runtime.notify).toHaveBeenCalledTimes(1);
    expect(runtime.notify).toHaveBeenCalledWith('disabled');
    expect(runtime.navigateToLogin).toHaveBeenCalledWith({ preserveRedirect: false });
    expect(runtime.fakeChannel.posted).toEqual([
      expect.objectContaining({ type: 'logout', reason: 'disabled' }),
    ]);
  });

  it('在途刷新返回前若触发 logoutSession，凭 sessionEpoch 丢弃晚到响应绝不复活已登出会话', async () => {
    let resolveRefresh: ((value: AuthTokenResponse) => void) | undefined;
    const runtime = setupRefreshRuntime({
      executeRefresh: vi.fn<() => Promise<AuthTokenResponse>>(
        () =>
          new Promise<AuthTokenResponse>((resolve) => {
            resolveRefresh = resolve;
          }),
      ),
    });
    useAuthStore.getState().setSession('stale-token', MOCK_ADMIN);

    const refreshPromise = refreshSession({ failedToken: 'stale-token' });
    await logoutSession();

    resolveRefresh?.({ accessToken: 'zombie-token', admin: MOCK_ADMIN });
    const result = await refreshPromise;

    expect(result).toBeNull();
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(runtime.fakeChannel.posted.filter((msg) => msg.type === 'session')).toHaveLength(0);
  });

  it('保锁等待窗口内刚提交的新令牌若立刻 401，等旧锁释放后启动新一轮刷新而不返回旧失败令牌', async () => {
    let callCount = 0;
    const runtime = setupRefreshRuntime({
      broadcastFlushMs: 25,
      executeRefresh: vi.fn<() => Promise<AuthTokenResponse>>(async () => {
        callCount += 1;
        return {
          accessToken: callCount === 1 ? 'fresh-token-1' : 'fresh-token-2',
          admin: MOCK_ADMIN,
        };
      }),
    });
    useAuthStore.getState().setSession('expired-token', MOCK_ADMIN);

    const firstPromise = refreshSession({ failedToken: 'expired-token' });
    // 等 executeRefresh 完成并进入 25ms 保锁等待窗口。
    await Promise.resolve();
    await Promise.resolve();
    expect(useAuthStore.getState().accessToken).toBe('fresh-token-1');

    const secondToken = await refreshSession({ failedToken: 'fresh-token-1' });
    const firstToken = await firstPromise;

    expect(firstToken).toBe('fresh-token-1');
    expect(secondToken).toBe('fresh-token-2');
    expect(runtime.executeRefresh).toHaveBeenCalledTimes(2);
  });

  it('冷启动匿名访问 401 仅静默置为 unauthenticated，不弹提示不广播不强跳', async () => {
    const unauthorizedError = createORPCErrorFromJson({
      defined: true,
      code: 'UNAUTHORIZED',
      message: '未授权访问',
      data: undefined,
    });
    const runtime = setupRefreshRuntime({
      executeRefresh: vi
        .fn<() => Promise<AuthTokenResponse>>()
        .mockRejectedValue(unauthorizedError),
    });

    const token = await refreshSession();

    expect(token).toBeNull();
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(runtime.clearQueryCache).not.toHaveBeenCalled();
    expect(runtime.notify).not.toHaveBeenCalled();
    expect(runtime.navigateToLogin).not.toHaveBeenCalled();
    expect(runtime.fakeChannel.posted).toHaveLength(0);
  });

  it('多路并发 invalidateSession 幂等早退，logoutSession 在离线报错时仍清态并广播且在途去重', async () => {
    const runtime = setupRefreshRuntime({
      executeLogout: vi.fn<() => Promise<void>>().mockRejectedValue(new Error('network offline')),
    });
    useAuthStore.getState().setSession('token-1', MOCK_ADMIN);

    await Promise.all([logoutSession(), logoutSession()]);
    invalidateSession({ reason: 'expired', broadcast: true });

    expect(runtime.executeLogout).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(runtime.clearQueryCache).toHaveBeenCalledTimes(1);
    expect(runtime.notify).toHaveBeenCalledTimes(1);
    expect(runtime.notify).toHaveBeenCalledWith('manual');
    expect(runtime.navigateToLogin).toHaveBeenCalledTimes(1);
    expect(runtime.fakeChannel.posted).toHaveLength(1);
  });

  it('startAuthSync 仅对同 admin.id 同步 profile 广播', () => {
    const runtime = setupRefreshRuntime();
    startAuthSync();
    useAuthStore.getState().setSession('token-1', MOCK_ADMIN);

    runtime.fakeChannel.emitFromPeer({
      type: 'profile',
      admin: { ...MOCK_ADMIN, id: 999, nickname: '他人昵称' },
      senderId: 'tab-peer',
      sentAt: Date.now(),
    });
    expect(useAuthStore.getState().admin?.nickname).toBe(MOCK_ADMIN.nickname);

    runtime.fakeChannel.emitFromPeer({
      type: 'profile',
      admin: { ...MOCK_ADMIN, nickname: '同步新昵称', avatarUrl: null },
      senderId: 'tab-peer',
      sentAt: Date.now(),
    });
    expect(useAuthStore.getState().admin?.nickname).toBe('同步新昵称');
  });

  it('主动登出在途时旧 refresh 拒绝不会劫持为 expired 提示或广播', async () => {
    const refreshDeferred = Promise.withResolvers<AuthTokenResponse>();
    const logoutDeferred = Promise.withResolvers<void>();
    const runtime = setupRefreshRuntime({
      executeRefresh: vi.fn<() => Promise<AuthTokenResponse>>(() => refreshDeferred.promise),
      executeLogout: vi.fn<() => Promise<void>>(() => logoutDeferred.promise),
    });
    useAuthStore.getState().setSession('token-1', MOCK_ADMIN);

    const refreshPromise = refreshSession({ failedToken: 'token-1' });
    const logoutPromise = logoutSession();

    refreshDeferred.reject(
      createORPCErrorFromJson({
        defined: true,
        code: 'UNAUTHORIZED',
        message: '未授权访问',
        data: undefined,
      }),
    );
    expect(await refreshPromise).toBeNull();
    expect(runtime.notify).not.toHaveBeenCalled();
    expect(runtime.fakeChannel.posted).toHaveLength(0);

    logoutDeferred.resolve();
    await logoutPromise;

    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(runtime.notify).toHaveBeenCalledTimes(1);
    expect(runtime.notify).toHaveBeenCalledWith('manual');
    expect(runtime.navigateToLogin).toHaveBeenCalledWith({ preserveRedirect: false });
    expect(runtime.fakeChannel.posted).toHaveLength(1);
    expect(runtime.fakeChannel.posted[0]).toMatchObject({ type: 'logout', reason: 'manual' });
  });

  it('兄弟页新登录到达后在途旧 refresh 拒绝不会误杀新会话', async () => {
    const refreshDeferred = Promise.withResolvers<AuthTokenResponse>();
    const runtime = setupRefreshRuntime({
      executeRefresh: vi.fn<() => Promise<AuthTokenResponse>>(() => refreshDeferred.promise),
    });
    startAuthSync();

    const refreshPromise = refreshSession();
    runtime.fakeChannel.emitFromPeer({
      type: 'session',
      accessToken: 'peer-fresh-token',
      admin: MOCK_ADMIN,
      senderId: 'tab-peer',
      sentAt: Date.now(),
    });

    refreshDeferred.reject(
      createORPCErrorFromJson({
        defined: true,
        code: 'UNAUTHORIZED',
        message: '未授权访问',
        data: undefined,
      }),
    );

    expect(await refreshPromise).toBeNull();
    expect(useAuthStore.getState()).toMatchObject({
      authStatus: 'authenticated',
      accessToken: 'peer-fresh-token',
      admin: MOCK_ADMIN,
    });
    expect(runtime.notify).not.toHaveBeenCalled();
    expect(runtime.fakeChannel.posted).toHaveLength(0);
  });
});

import { ORPCError } from '@orpc/client';

import type { AuthAdmin, AuthTokenResponse } from '@moelian/contracts/auth';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { authChannel } from './auth-channel';
import type { AuthChannel, AuthChannelMessage, AuthLogoutReason } from './auth-channel';
import { useAuthStore } from './auth.store';
import type { AuthStatus } from './auth.store';

export const AUTH_REFRESH_LOCK_NAME = 'moelian:auth:refresh';
const DEFAULT_BROADCAST_FLUSH_MS = 25;
const ADMIN_DISABLED_CODE: AppErrorCode = 'ADMIN_DISABLED';

export interface AuthRuntimeHandlers {
  readonly executeRefresh: () => Promise<AuthTokenResponse>;
  readonly executeLogout: () => Promise<void>;
  readonly clearQueryCache: () => void;
  readonly navigateToLogin: (options: { readonly preserveRedirect: boolean }) => void;
  readonly navigateAfterPeerLogin: () => void;
  readonly notify: (reason: AuthLogoutReason) => void;
  readonly channel?: AuthChannel;
  readonly broadcastFlushMs?: number;
}

export interface RefreshSessionOptions {
  readonly failedToken?: string | null;
}

export interface InvalidateSessionOptions {
  readonly reason: AuthLogoutReason;
  readonly broadcast: boolean;
}

interface InFlightRefreshState {
  readonly promise: Promise<string | null>;
  committedToken: string | null;
}

let runtimeHandlers: AuthRuntimeHandlers | null = null;
let inFlightRefresh: InFlightRefreshState | null = null;
let inFlightLogout: Promise<void> | null = null;
let unsubscribeChannel: (() => void) | null = null;
let sessionEpoch = 0;
let lastInvalidationReason: AuthLogoutReason | null = null;

const getActiveChannel = (): AuthChannel => runtimeHandlers?.channel ?? authChannel;

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const getWebLocks = (): LockManager | undefined => {
  if (typeof navigator === 'undefined') {
    return undefined;
  }
  const candidate: unknown = Reflect.get(navigator, 'locks');
  if (
    typeof candidate === 'object' &&
    candidate !== null &&
    'request' in candidate &&
    typeof candidate.request === 'function'
  ) {
    return navigator.locks;
  }
  return undefined;
};

const isTokenAlreadyFresh = (
  currentToken: string | null,
  failedToken: string | null | undefined,
): currentToken is string =>
  currentToken !== null && (failedToken === undefined || currentToken !== failedToken);

const isAdminDisabledError = (error: unknown): boolean =>
  error instanceof ORPCError && error.code === ADMIN_DISABLED_CODE;

export const getLastInvalidationReason = (): AuthLogoutReason | null => lastInvalidationReason;

export const commitLoginSession = (accessToken: string, admin: AuthAdmin): void => {
  sessionEpoch += 1;
  lastInvalidationReason = null;
  useAuthStore.getState().setSession(accessToken, admin);
  getActiveChannel().postSession(accessToken, admin);
};

export const commitProfileUpdate = (admin: AuthAdmin): void => {
  useAuthStore.getState().updateAdmin(admin);
  getActiveChannel().postProfile(admin);
};

export const clearLoginDisabledSession = (): void => {
  sessionEpoch += 1;
  useAuthStore.getState().clearSession('unauthenticated');
  runtimeHandlers?.clearQueryCache();
};

const runInvalidateSession = (options: InvalidateSessionOptions): boolean => {
  const store = useAuthStore.getState();
  const prevStatus: AuthStatus = store.authStatus;
  if (prevStatus === 'unauthenticated') {
    return false;
  }

  sessionEpoch += 1;
  lastInvalidationReason = options.reason;

  if (prevStatus === 'unknown' && options.reason === 'expired') {
    store.clearSession('unauthenticated');
    return false;
  }

  store.clearSession('unauthenticated');
  const activeRuntime = runtimeHandlers;
  activeRuntime?.clearQueryCache();

  if (options.broadcast) {
    getActiveChannel().postLogout(options.reason);
  }
  activeRuntime?.notify(options.reason);

  // 冷启动水合态（unknown）交由路由 beforeLoad 统一决策重定向，避免竞争二次跳转。
  if (prevStatus === 'authenticated') {
    activeRuntime?.navigateToLogin({ preserveRedirect: options.reason === 'expired' });
  }
  return options.broadcast;
};

export const invalidateSession = (options: InvalidateSessionOptions): void => {
  runInvalidateSession(options);
};

const handleChannelMessage = (message: AuthChannelMessage): void => {
  switch (message.type) {
    case 'session': {
      sessionEpoch += 1;
      lastInvalidationReason = null;
      useAuthStore.getState().setSession(message.accessToken, message.admin);
      runtimeHandlers?.navigateAfterPeerLogin();
      return;
    }
    case 'profile': {
      const state = useAuthStore.getState();
      if (state.authStatus === 'authenticated' && state.admin?.id === message.admin.id) {
        state.updateAdmin(message.admin);
      }
      return;
    }
    case 'logout': {
      invalidateSession({ reason: message.reason, broadcast: false });
      return;
    }
  }
};

export const configureAuthRuntime = (handlers: AuthRuntimeHandlers): void => {
  const prevChannel = getActiveChannel();
  runtimeHandlers = handlers;
  const nextChannel = getActiveChannel();
  if (unsubscribeChannel !== null && prevChannel !== nextChannel) {
    unsubscribeChannel();
    unsubscribeChannel = nextChannel.subscribe(handleChannelMessage);
  }
};

export const startAuthSync = (): (() => void) => {
  unsubscribeChannel ??= getActiveChannel().subscribe(handleChannelMessage);
  return () => {
    if (unsubscribeChannel !== null) {
      unsubscribeChannel();
      unsubscribeChannel = null;
    }
  };
};

export const refreshSession = (options?: RefreshSessionOptions): Promise<string | null> => {
  const failedToken = options?.failedToken;
  const initialState = useAuthStore.getState();
  if (isTokenAlreadyFresh(initialState.accessToken, failedToken)) {
    return Promise.resolve(initialState.accessToken);
  }
  if (failedToken !== undefined && initialState.authStatus === 'unauthenticated') {
    return Promise.resolve(null);
  }

  if (inFlightRefresh !== null) {
    // 若在 25ms 保锁窗口内刚提交的新令牌立刻 401，等旧刷新收尾后再启动新一轮刷新。
    if (inFlightRefresh.committedToken !== null && failedToken === inFlightRefresh.committedToken) {
      return inFlightRefresh.promise.then(() => refreshSession(options));
    }
    return inFlightRefresh.promise;
  }

  let currentStateRef: InFlightRefreshState | null = null;

  const runLocked = async (): Promise<string | null> => {
    const state = useAuthStore.getState();
    if (isTokenAlreadyFresh(state.accessToken, failedToken)) {
      return state.accessToken;
    }
    if (failedToken !== undefined && state.authStatus === 'unauthenticated') {
      return null;
    }

    const runtime = runtimeHandlers;
    if (runtime === null) {
      throw new Error('Auth runtime has not been configured before refreshSession()');
    }

    const channel = getActiveChannel();
    const flushMs = runtime.broadcastFlushMs ?? DEFAULT_BROADCAST_FLUSH_MS;
    const startEpoch = sessionEpoch;

    try {
      const response = await runtime.executeRefresh();
      // 防止在途刷新晚到复活已被登出或停用的会话。
      if (sessionEpoch !== startEpoch) {
        return null;
      }
      lastInvalidationReason = null;
      useAuthStore.getState().setSession(response.accessToken, response.admin);
      if (currentStateRef !== null) {
        currentStateRef.committedToken = response.accessToken;
      }
      channel.postSession(response.accessToken, response.admin);
      // 短暂保锁让兄弟标签页先消费 BroadcastChannel 新令牌，避免锁交接早于跨页广播投递。
      if (channel.supported && flushMs > 0) {
        await wait(flushMs);
      }
      return response.accessToken;
    } catch (error: unknown) {
      // 在途刷新失败若晚于登出或兄弟页新登录，直接丢弃以免劫持登出或误杀新会话。
      if (sessionEpoch !== startEpoch) {
        return null;
      }
      const reason: AuthLogoutReason = isAdminDisabledError(error) ? 'disabled' : 'expired';
      const didBroadcast = runInvalidateSession({ reason, broadcast: true });
      if (didBroadcast && channel.supported && flushMs > 0) {
        await wait(flushMs);
      }
      return null;
    }
  };

  const locks = getWebLocks();
  const execution =
    locks !== undefined
      ? locks.request(AUTH_REFRESH_LOCK_NAME, { mode: 'exclusive' }, runLocked)
      : runLocked();

  const stateEntry: InFlightRefreshState = {
    promise: execution.finally(() => {
      if (inFlightRefresh === stateEntry) {
        inFlightRefresh = null;
      }
    }),
    committedToken: null,
  };
  currentStateRef = stateEntry;
  inFlightRefresh = stateEntry;
  return stateEntry.promise;
};

export const logoutSession = (): Promise<void> => {
  if (inFlightLogout !== null) {
    return inFlightLogout;
  }

  sessionEpoch += 1;
  const runtime = runtimeHandlers;
  const execution = (async (): Promise<void> => {
    try {
      if (runtime !== null) {
        await runtime.executeLogout();
      }
    } catch {
      // pass
    } finally {
      invalidateSession({ reason: 'manual', broadcast: true });
    }
  })().finally(() => {
    inFlightLogout = null;
  });

  inFlightLogout = execution;
  return execution;
};

export const resetAuthRefreshRuntimeForTests = (): void => {
  if (unsubscribeChannel !== null) {
    unsubscribeChannel();
    unsubscribeChannel = null;
  }
  runtimeHandlers = null;
  inFlightRefresh = null;
  inFlightLogout = null;
  sessionEpoch = 0;
  lastInvalidationReason = null;
};

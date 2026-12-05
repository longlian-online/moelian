import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';
import { createTanstackQueryUtils } from '@orpc/tanstack-query';
import { z } from 'zod';
import { create } from 'zustand';

import { adminContract } from '@moelian/contracts/admin';
import { authContract, AuthTokenResponseSchema, AuthUserSchema } from '@moelian/contracts/auth';
import type { AuthUser } from '@moelian/contracts/auth';
import { ERROR_STATUS_MAP } from '@moelian/contracts/errors';

import { resolveApiEndpoint } from './env';
import type { ApiEndpoint } from './env';

export interface PlaygroundAuthState {
  readonly accessToken: string | null;
  readonly user: AuthUser | null;
  readonly version: number;
  readonly lastSyncSource: 'none' | 'local' | 'broadcast';
}

export interface AuthAwareFetchOptions {
  readonly endpoint: ApiEndpoint;
  readonly baseFetch?: typeof fetch;
  readonly getAuthState: () => {
    readonly accessToken: string | null;
    readonly version: number;
  };
  readonly onRefreshed: (accessToken: string, user: AuthUser) => void;
  readonly onRefreshFailed: () => void;
  readonly lockName?: string;
  readonly broadcastFlushMs?: number;
  readonly hasBroadcastChannel?: () => boolean;
}

const AUTH_CHANNEL_NAME = 'moelian:auth';
const AUTH_REFRESH_LOCK_NAME = 'moelian:auth:refresh';
const BROADCAST_FLUSH_MS = 25;
const AUTH_REFRESH_EXEMPT_ACTIONS = new Set(['login', 'refresh', 'logout']);

const AuthChannelMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('refreshed'),
    accessToken: z.string().min(1),
    user: AuthUserSchema,
  }),
  z.object({
    type: z.literal('logged-out'),
  }),
]);

type AuthChannelMessage = z.infer<typeof AuthChannelMessageSchema>;

const apiContract = {
  auth: authContract,
  admin: adminContract,
};

type ApiContractClient = ContractRouterClient<typeof apiContract>;

export const usePlaygroundAuthStore = create<PlaygroundAuthState>(() => ({
  accessToken: null,
  user: null,
  version: 0,
  lastSyncSource: 'none',
}));

const authChannel: BroadcastChannel | null =
  typeof BroadcastChannel === 'function' ? new BroadcastChannel(AUTH_CHANNEL_NAME) : null;

const postAuthBroadcast = (message: AuthChannelMessage): void => {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel.postMessage 仅接受单参数且天然同源
  authChannel?.postMessage(message);
};

if (authChannel !== null) {
  authChannel.addEventListener('message', (event: MessageEvent<unknown>) => {
    const parsed = AuthChannelMessageSchema.safeParse(event.data);
    if (!parsed.success) {
      return;
    }
    if (parsed.data.type === 'refreshed') {
      const { accessToken, user } = parsed.data;
      usePlaygroundAuthStore.setState((prev) => ({
        accessToken,
        user,
        version: prev.version + 1,
        lastSyncSource: 'broadcast',
      }));
      return;
    }
    usePlaygroundAuthStore.setState((prev) => ({
      accessToken: null,
      user: null,
      version: prev.version + 1,
      lastSyncSource: 'broadcast',
    }));
  });
}

export const setPlaygroundAuthSession = (
  accessToken: string,
  user: AuthUser,
  options?: { readonly broadcast?: boolean },
): void => {
  usePlaygroundAuthStore.setState((prev) => ({
    accessToken,
    user,
    version: prev.version + 1,
    lastSyncSource: 'local',
  }));
  if (options?.broadcast === true) {
    postAuthBroadcast({ type: 'refreshed', accessToken, user });
  }
};

export const corruptPlaygroundAccessToken = (
  placeholder: string | null = 'expired.token',
): void => {
  usePlaygroundAuthStore.setState((prev) => ({
    ...prev,
    accessToken: placeholder,
    lastSyncSource: 'local',
  }));
};

export const clearPlaygroundAuthSession = (options?: { readonly broadcast?: boolean }): void => {
  usePlaygroundAuthStore.setState((prev) => ({
    accessToken: null,
    user: null,
    version: prev.version + 1,
    lastSyncSource: 'local',
  }));
  if (options?.broadcast === true) {
    postAuthBroadcast({ type: 'logged-out' });
  }
};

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

const buildRefreshUrl = (endpoint: ApiEndpoint): string => {
  const prefix = endpoint.url === '/' ? '' : endpoint.url;
  return `${endpoint.origin ?? ''}${prefix}/auth/refresh`;
};

const isAuthRefreshExemptPath = (path: ReadonlyArray<string>): boolean =>
  path[0] === 'auth' && path[1] !== undefined && AUTH_REFRESH_EXEMPT_ACTIONS.has(path[1]);

const cloneHeadersWithBearer = (
  initHeaders: HeadersInit | undefined,
  accessToken: string | null,
): Headers => {
  const headers = new Headers(initHeaders);
  if (accessToken !== null && accessToken.length > 0) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  } else {
    headers.delete('Authorization');
  }
  return headers;
};

export const createAuthAwareFetch = (options: AuthAwareFetchOptions) => {
  const baseFetch = options.baseFetch ?? globalThis.fetch.bind(globalThis);
  const refreshUrl = buildRefreshUrl(options.endpoint);
  const lockName = options.lockName ?? AUTH_REFRESH_LOCK_NAME;
  const broadcastFlushMs = options.broadcastFlushMs ?? BROADCAST_FLUSH_MS;
  const hasBroadcastChannel = options.hasBroadcastChannel ?? (() => authChannel !== null);

  let inFlightRefresh: Promise<string | null> | null = null;

  const runRefreshLocked = async (observedVersion: number): Promise<string | null> => {
    const current = options.getAuthState();
    if (current.version !== observedVersion) {
      return current.accessToken;
    }

    const response = await baseFetch(refreshUrl, {
      method: 'POST',
      credentials: 'include',
    });

    if (!response.ok) {
      options.onRefreshFailed();
      if (hasBroadcastChannel() && broadcastFlushMs > 0) {
        await wait(broadcastFlushMs);
      }
      return null;
    }

    const payload: unknown = await response.json();
    const parsed = AuthTokenResponseSchema.safeParse(payload);
    if (!parsed.success) {
      options.onRefreshFailed();
      return null;
    }

    options.onRefreshed(parsed.data.accessToken, parsed.data.user);
    // 短暂保锁让兄弟标签页先消费 BroadcastChannel 令牌，避免锁交接早于跨页广播投递
    if (hasBroadcastChannel() && broadcastFlushMs > 0) {
      await wait(broadcastFlushMs);
    }
    return parsed.data.accessToken;
  };

  const refreshSingleFlight = (observedVersion: number): Promise<string | null> => {
    const current = options.getAuthState();
    if (current.version !== observedVersion) {
      return Promise.resolve(current.accessToken);
    }
    if (inFlightRefresh !== null) {
      return inFlightRefresh;
    }

    const locks = getWebLocks();
    const execution =
      locks !== undefined
        ? locks.request(lockName, () => runRefreshLocked(observedVersion))
        : runRefreshLocked(observedVersion);

    const promise = execution.finally(() => {
      inFlightRefresh = null;
    });
    inFlightRefresh = promise;
    return promise;
  };

  return async (
    url: string,
    init: RequestInit,
    _clientOptions: unknown,
    path: ReadonlyArray<string>,
  ): Promise<Response> => {
    const { accessToken, version } = options.getAuthState();
    const firstResponse = await baseFetch(url, {
      ...init,
      credentials: 'include',
      headers: cloneHeadersWithBearer(init.headers, accessToken),
    });

    if (firstResponse.status !== ERROR_STATUS_MAP.UNAUTHORIZED || isAuthRefreshExemptPath(path)) {
      return firstResponse;
    }

    const nextToken = await refreshSingleFlight(version);
    if (nextToken === null) {
      return firstResponse;
    }

    return baseFetch(url, {
      ...init,
      credentials: 'include',
      headers: cloneHeadersWithBearer(init.headers, nextToken),
    });
  };
};

const apiEndpoint = resolveApiEndpoint(import.meta.env.VITE_API_BASE_URL);

const link = new OpenAPILink(apiContract, {
  ...(apiEndpoint.origin !== undefined ? { origin: apiEndpoint.origin } : {}),
  url: apiEndpoint.url,
  fetch: createAuthAwareFetch({
    endpoint: apiEndpoint,
    getAuthState: () => {
      const state = usePlaygroundAuthStore.getState();
      return { accessToken: state.accessToken, version: state.version };
    },
    onRefreshed: (accessToken, user) => {
      setPlaygroundAuthSession(accessToken, user, { broadcast: true });
    },
    onRefreshFailed: () => {
      clearPlaygroundAuthSession({ broadcast: true });
    },
  }),
});

export const orpcClient: ApiContractClient = createORPCClient(link);
export const orpc = createTanstackQueryUtils(orpcClient);

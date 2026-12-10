import { createORPCClient, isORPCErrorJson, ORPCError } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';
import { createTanstackQueryUtils } from '@orpc/tanstack-query';

import { adminContract } from '@moelian/contracts/admin';
import { authContract } from '@moelian/contracts/auth';
import { APP_ERRORS, ERROR_STATUS_MAP } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { resolveApiEndpoint } from './env';

const AUTH_LOGIN_PROCEDURE = 'auth.login';
const AUTH_REFRESH_PROCEDURE = 'auth.refresh';
const AUTH_LOGOUT_PROCEDURE = 'auth.logout';
const ADMIN_DISABLED_CODE: AppErrorCode = 'ADMIN_DISABLED';
const UNAUTHORIZED_CODE: AppErrorCode = 'UNAUTHORIZED';
const BEARER_HEADER_RE = /^Bearer[ \t]+(\S+)$/i;

interface OrpcRefreshSessionOptions {
  failedToken?: string | null;
}

interface OrpcInvalidateSessionOptions {
  reason: 'disabled' | 'expired';
  broadcast: boolean;
}

export interface OrpcAuthAdapter {
  getAccessToken: () => string | null;
  isUnauthenticated: () => boolean;
  refreshSession: (options?: OrpcRefreshSessionOptions) => Promise<string | null>;
  invalidateSession: (options: OrpcInvalidateSessionOptions) => void;
  clearLoginDisabledState: () => void;
}

const DEFAULT_ORPC_AUTH_ADAPTER: Readonly<OrpcAuthAdapter> = {
  getAccessToken: () => null,
  isUnauthenticated: () => false,
  refreshSession: () => Promise.resolve(null),
  invalidateSession: () => undefined,
  clearLoginDisabledState: () => undefined,
};

let activeAuthAdapter: Readonly<OrpcAuthAdapter> = DEFAULT_ORPC_AUTH_ADAPTER;

export const configureOrpcAuth = (adapter: OrpcAuthAdapter): void => {
  activeAuthAdapter = adapter;
};

export const resetOrpcAuthForTests = (): void => {
  activeAuthAdapter = DEFAULT_ORPC_AUTH_ADAPTER;
};

export const APP_ERROR_MESSAGE_MAP: ReadonlyMap<string, string> = new Map<string, string>(
  Object.entries(APP_ERRORS).map(([code, spec]) => [code, spec.message]),
);

export const extractOrpcErrorCode = (error: unknown): string | undefined =>
  error instanceof ORPCError && typeof error.code === 'string' ? error.code : undefined;

export const isSessionInvalidatedError = (error: unknown): boolean => {
  const code = extractOrpcErrorCode(error);
  if (code === ADMIN_DISABLED_CODE) {
    return true;
  }
  return code === UNAUTHORIZED_CODE && activeAuthAdapter.isUnauthenticated();
};

export const AUTH_REFRESH_EXEMPT_PROCEDURES: ReadonlySet<string> = new Set([
  AUTH_LOGIN_PROCEDURE,
  AUTH_REFRESH_PROCEDURE,
  AUTH_LOGOUT_PROCEDURE,
]);

export interface AdminOrpcFetchDeps extends Pick<
  OrpcAuthAdapter,
  'refreshSession' | 'invalidateSession' | 'clearLoginDisabledState'
> {
  baseFetch?: typeof fetch;
}

const apiContract = {
  auth: authContract,
  admin: adminContract,
};

type ApiContractClient = ContractRouterClient<typeof apiContract>;

const extractBearerToken = (headersInit: HeadersInit | undefined): string | null => {
  const authorization = new Headers(headersInit).get('authorization');
  if (authorization === null) {
    return null;
  }
  const match = BEARER_HEADER_RE.exec(authorization.trim());
  return match?.[1] ?? null;
};

const readOrpcErrorCode = async (response: Response): Promise<string | null> => {
  try {
    // 必须操作 clone() 保留原响应流供 OpenAPILinkCodec.decodeResponse 二次读取。
    const payload: unknown = await response.clone().json();
    return isORPCErrorJson(payload) ? payload.code : null;
  } catch {
    return null;
  }
};

export const createAdminOrpcFetch = (deps: AdminOrpcFetchDeps) => {
  const executeFetch: typeof fetch = (input, fetchInit) =>
    deps.baseFetch !== undefined
      ? deps.baseFetch(input, fetchInit)
      : globalThis.fetch(input, fetchInit);

  const handleForbiddenResponse = async (response: Response, procedure: string): Promise<void> => {
    // auth.refresh 的 403 ADMIN_DISABLED 由 refreshSession 锁内单一出口清态与保锁广播。
    if (procedure === AUTH_REFRESH_PROCEDURE) {
      return;
    }
    const code = await readOrpcErrorCode(response);
    if (code !== ADMIN_DISABLED_CODE) {
      return;
    }
    if (procedure === AUTH_LOGIN_PROCEDURE) {
      deps.clearLoginDisabledState();
      return;
    }
    deps.invalidateSession({ reason: 'disabled', broadcast: true });
  };

  return async (
    url: string,
    init: RequestInit,
    _clientOptions: unknown,
    path: ReadonlyArray<string>,
  ): Promise<Response> => {
    const procedure = path.join('.');
    const requestBearerToken = extractBearerToken(init.headers);

    const firstResponse = await executeFetch(url, {
      ...init,
      credentials: 'include',
    });

    if (firstResponse.status === ERROR_STATUS_MAP.FORBIDDEN) {
      await handleForbiddenResponse(firstResponse, procedure);
      return firstResponse;
    }

    if (
      firstResponse.status !== ERROR_STATUS_MAP.UNAUTHORIZED ||
      AUTH_REFRESH_EXEMPT_PROCEDURES.has(procedure)
    ) {
      return firstResponse;
    }

    const nextToken = await deps.refreshSession({ failedToken: requestBearerToken });
    if (nextToken === null) {
      return firstResponse;
    }

    const replayHeaders = new Headers(init.headers);
    replayHeaders.set('Authorization', `Bearer ${nextToken}`);

    const replayResponse = await executeFetch(url, {
      ...init,
      headers: replayHeaders,
      credentials: 'include',
    });

    if (replayResponse.status === ERROR_STATUS_MAP.FORBIDDEN) {
      await handleForbiddenResponse(replayResponse, procedure);
      return replayResponse;
    }

    if (replayResponse.status === ERROR_STATUS_MAP.UNAUTHORIZED) {
      deps.invalidateSession({ reason: 'expired', broadcast: true });
    }

    return replayResponse;
  };
};

const apiEndpoint = resolveApiEndpoint(import.meta.env.VITE_API_BASE_URL);

const link = new OpenAPILink(apiContract, {
  ...(apiEndpoint.origin !== undefined ? { origin: apiEndpoint.origin } : {}),
  url: apiEndpoint.url,
  headers: (_options, path) => {
    if (AUTH_REFRESH_EXEMPT_PROCEDURES.has(path.join('.'))) {
      return {};
    }
    const accessToken = activeAuthAdapter.getAccessToken();
    return accessToken !== null && accessToken.length > 0
      ? { Authorization: `Bearer ${accessToken}` }
      : {};
  },
  fetch: createAdminOrpcFetch({
    refreshSession: (options) => activeAuthAdapter.refreshSession(options),
    invalidateSession: (options) => activeAuthAdapter.invalidateSession(options),
    clearLoginDisabledState: () => activeAuthAdapter.clearLoginDisabledState(),
  }),
});

export const orpcClient: ApiContractClient = createORPCClient(link);
export const orpc = createTanstackQueryUtils(orpcClient);

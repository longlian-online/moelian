import { createORPCClient } from '@orpc/client';
import type { StandardUrl } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';

import { userContract } from '@moelian/contracts/user';

import { resolvePublicApiBaseUrl } from './usePublicApi';

export type UserApiClient = ContractRouterClient<typeof userContract>;

const DEFAULT_USER_API_BASE_URL = 'http://localhost:3001';
const ABSOLUTE_HTTP_URL_RE = /^https?:\/\//i;
const LEADING_SLASH_RE = /^\/+/;
const TRAILING_SLASH_RE = /\/+$/;

const userClientCacheByNuxtApp = new WeakMap<object, UserApiClient>();

const normalizePath = (rawPath: string): StandardUrl => {
  const withoutLeading = rawPath.replace(LEADING_SLASH_RE, '');
  const withoutTrailing = withoutLeading.replace(TRAILING_SLASH_RE, '');
  return withoutTrailing.length === 0 ? '/' : `/${withoutTrailing}`;
};

const resolveUserApiEndpoint = (rawBaseUrl?: string): { origin?: string; url: StandardUrl } => {
  const trimmed = rawBaseUrl?.trim() ?? '';
  const target = trimmed.length > 0 ? trimmed : DEFAULT_USER_API_BASE_URL;
  if (ABSOLUTE_HTTP_URL_RE.test(target)) {
    const parsed = new URL(target);
    return {
      origin: parsed.origin,
      url: normalizePath(parsed.pathname),
    };
  }
  return { url: normalizePath(target) };
};

export const createUserApiClient = (baseUrl: string, baseFetch?: typeof fetch): UserApiClient => {
  const endpoint = resolveUserApiEndpoint(baseUrl);
  // 包装调用 globalThis.fetch 保留默认全局 receiver，避免浏览器抛出 Illegal invocation。
  const executeFetch: typeof fetch = (input, init) =>
    baseFetch !== undefined ? baseFetch(input, init) : globalThis.fetch(input, init);

  // 所有 /user/* 接口统一携带同源/受信任跨域会话 Cookie 并禁用浏览器缓存。
  const link = new OpenAPILink(userContract, {
    ...(endpoint.origin !== undefined ? { origin: endpoint.origin } : {}),
    url: endpoint.url,
    fetch: (requestUrl, init) =>
      executeFetch(requestUrl, {
        ...init,
        credentials: 'include',
        cache: 'no-store',
      }),
  });

  return createORPCClient(link);
};

export const useUserApi = (): UserApiClient => {
  if (import.meta.server) {
    throw new Error('useUserApi 仅限浏览器端调用，公开 SSR 链路禁止读取读者登录态');
  }
  const nuxtApp = useNuxtApp();
  const cached = userClientCacheByNuxtApp.get(nuxtApp);
  if (cached) {
    return cached;
  }
  const config = useRuntimeConfig();
  const baseUrl = resolvePublicApiBaseUrl(config, false);
  const client = createUserApiClient(baseUrl);
  userClientCacheByNuxtApp.set(nuxtApp, client);
  return client;
};

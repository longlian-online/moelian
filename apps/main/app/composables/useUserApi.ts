import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';

import { resolveApiBaseUrl, resolveApiEndpoint } from '#shared/utils/api-endpoint';
import { userContract } from '@moelian/contracts/user';

interface UserApiClientContext {
  keepalive?: boolean;
}

export type UserApiClient = ContractRouterClient<typeof userContract, UserApiClientContext>;

const userClientCacheByNuxtApp = new WeakMap<object, UserApiClient>();

export const createUserApiClient = (baseUrl: string, baseFetch?: typeof fetch): UserApiClient => {
  const endpoint = resolveApiEndpoint(baseUrl);
  // 包装调用 globalThis.fetch 保留默认全局 receiver，避免浏览器抛出 Illegal invocation。
  const executeFetch: typeof fetch = (input, init) =>
    baseFetch !== undefined ? baseFetch(input, init) : globalThis.fetch(input, init);

  // 所有 /user/* 接口统一携带同源/受信任跨域会话 Cookie 并禁用浏览器缓存。
  const link = new OpenAPILink<UserApiClientContext>(userContract, {
    ...(endpoint.origin !== undefined ? { origin: endpoint.origin } : {}),
    url: endpoint.url,
    fetch: (requestUrl, init, options) =>
      executeFetch(requestUrl, {
        ...init,
        credentials: 'include',
        cache: 'no-store',
        ...(options.context.keepalive ? { keepalive: true } : {}),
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
  const baseUrl = resolveApiBaseUrl(config, false);
  const client = createUserApiClient(baseUrl);
  userClientCacheByNuxtApp.set(nuxtApp, client);
  return client;
};

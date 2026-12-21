import { createORPCClient, ORPCError, ResponseError } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';

import { resolveApiBaseUrl, resolveApiEndpoint } from '#shared/utils/api-endpoint';
import { publicContract } from '@moelian/contracts/public';

interface PublicApiCallContext {
  keepalive?: boolean;
}

export type PublicApiClient = ContractRouterClient<typeof publicContract, PublicApiCallContext>;

const clientCacheByNuxtApp = new WeakMap<object, PublicApiClient>();

const attachHttpStatusCode = (error: unknown, isServer = false): unknown => {
  if (!(error instanceof ORPCError) && !(error instanceof ResponseError)) {
    return error;
  }
  const statusCode = extractOrpcErrorStatus(error);
  if (statusCode !== undefined) {
    // Nuxt 4.7 生产态 SSR 会将非 NuxtError 错误脱敏为 500；404 须显式包装为受信任的 NuxtError。
    if (isServer && statusCode === 404) {
      return createError({ statusCode: 404, statusMessage: 'Not Found' });
    }
    // oRPC v2 错误不含 statusCode，补齐后 Nuxt useAsyncData 经 h3 createError 序列化时可保真 404/429 等状态。
    Object.defineProperty(error, 'statusCode', {
      value: statusCode,
      configurable: true,
      enumerable: false,
      writable: true,
    });
  }
  return error;
};

export const createPublicApiClient = (
  baseUrl: string,
  baseFetch?: typeof fetch,
  isServer = false,
): PublicApiClient => {
  const endpoint = resolveApiEndpoint(baseUrl);
  const executeFetch: typeof fetch = (input, init) =>
    baseFetch !== undefined ? baseFetch(input, init) : globalThis.fetch(input, init);

  const link = new OpenAPILink<PublicApiCallContext>(publicContract, {
    ...(endpoint.origin !== undefined ? { origin: endpoint.origin } : {}),
    url: endpoint.url,
    interceptors: [
      async (options) => {
        try {
          return await options.next();
        } catch (error) {
          throw attachHttpStatusCode(error, isServer);
        }
      },
    ],
    fetch: (requestUrl, init, options) =>
      executeFetch(requestUrl, {
        ...init,
        credentials: 'omit',
        ...(options.context.keepalive === true ? { keepalive: true } : {}),
      }),
  });

  return createORPCClient(link);
};

export const usePublicApi = (): PublicApiClient => {
  const nuxtApp = useNuxtApp();
  const cached = clientCacheByNuxtApp.get(nuxtApp);
  if (cached) {
    return cached;
  }
  const config = useRuntimeConfig();
  const baseUrl = resolveApiBaseUrl(config, import.meta.server);
  const client = createPublicApiClient(baseUrl, undefined, import.meta.server);
  clientCacheByNuxtApp.set(nuxtApp, client);
  return client;
};

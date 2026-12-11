import { createORPCClient, isORPCErrorJson, ORPCError, ResponseError } from '@orpc/client';
import type { StandardUrl } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi/fetch';

import { resolveErrorStatus } from '@moelian/contracts/errors';
import { publicContract } from '@moelian/contracts/public';
import { readerContract } from '@moelian/contracts/reader';

interface PublicApiCallContext {
  keepalive?: boolean;
}

export type PublicApiClient = ContractRouterClient<typeof publicContract, PublicApiCallContext>;
type ReaderApiClient = ContractRouterClient<typeof readerContract>;

interface PublicApiRuntimeConfig {
  apiInternalBaseUrl?: string;
  public: {
    apiBaseUrl?: string;
  };
}

interface ResolvedPublicApiEndpoint {
  origin?: string;
  url: StandardUrl;
}

const DEFAULT_PUBLIC_API_BASE_URL = 'http://localhost:3001';
const ABSOLUTE_HTTP_URL_RE = /^https?:\/\//i;
const LEADING_SLASH_RE = /^\/+/;
const TRAILING_SLASH_RE = /\/+$/;
const POSITIVE_INT_STRING_RE = /^\d+$/;

const clientCacheByNuxtApp = new WeakMap<object, PublicApiClient>();
const readerClientCacheByNuxtApp = new WeakMap<object, ReaderApiClient>();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const normalizePath = (rawPath: string): StandardUrl => {
  const withoutLeading = rawPath.replace(LEADING_SLASH_RE, '');
  const withoutTrailing = withoutLeading.replace(TRAILING_SLASH_RE, '');
  return withoutTrailing.length === 0 ? '/' : `/${withoutTrailing}`;
};

const resolvePublicApiEndpoint = (rawBaseUrl?: string): ResolvedPublicApiEndpoint => {
  const trimmed = rawBaseUrl?.trim() ?? '';
  const target = trimmed.length > 0 ? trimmed : DEFAULT_PUBLIC_API_BASE_URL;
  if (ABSOLUTE_HTTP_URL_RE.test(target)) {
    const parsed = new URL(target);
    return {
      origin: parsed.origin,
      url: normalizePath(parsed.pathname),
    };
  }
  return { url: normalizePath(target) };
};

export const resolvePublicApiBaseUrl = (
  config: PublicApiRuntimeConfig,
  isServer: boolean,
): string => {
  // 仅服务端读取私有键，避免 Nuxt 客户端 runtimeConfig Proxy 抛出 NUXT_E1003 警告。
  if (isServer) {
    const internalUrl = config.apiInternalBaseUrl?.trim();
    if (internalUrl && internalUrl.length > 0) {
      return internalUrl;
    }
  }
  const publicUrl = config.public.apiBaseUrl?.trim();
  if (publicUrl && publicUrl.length > 0) {
    return publicUrl;
  }
  return DEFAULT_PUBLIC_API_BASE_URL;
};

const attachHttpStatusCode = (error: unknown): unknown => {
  if (!(error instanceof ORPCError) && !(error instanceof ResponseError)) {
    return error;
  }
  const statusCode = extractOrpcErrorStatus(error);
  if (statusCode !== undefined) {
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
): PublicApiClient => {
  const endpoint = resolvePublicApiEndpoint(baseUrl);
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
          throw attachHttpStatusCode(error);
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
  const baseUrl = resolvePublicApiBaseUrl(config, import.meta.server);
  const client = createPublicApiClient(baseUrl);
  clientCacheByNuxtApp.set(nuxtApp, client);
  return client;
};

const READER_TOKEN_STORAGE_KEY = 'moelian_reader_token';

export const readReaderToken = (): string | null => {
  if (!import.meta.client) return null;
  try {
    const token = window.localStorage.getItem(READER_TOKEN_STORAGE_KEY);
    return token && token.length > 0 ? token : null;
  } catch {
    return null;
  }
};

export const writeReaderToken = (token: string | null): void => {
  if (!import.meta.client) return;
  try {
    if (token) {
      window.localStorage.setItem(READER_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(READER_TOKEN_STORAGE_KEY);
    }
  } catch {
    // pass
  }
};

export const createReaderApiClient = (
  baseUrl: string,
  baseFetch: typeof fetch = globalThis.fetch,
): ReaderApiClient => {
  const link = new OpenAPILink(readerContract, {
    ...resolvePublicApiEndpoint(baseUrl),
    fetch: (requestUrl, init) => {
      const headers = new Headers(init.headers);
      const token = readReaderToken();
      if (token && !headers.has('authorization')) {
        headers.set('authorization', `Bearer ${token}`);
      }
      return baseFetch(requestUrl, {
        ...init,
        headers,
        credentials: 'omit',
        cache: 'no-store',
      });
    },
  });
  return createORPCClient(link);
};

export const useReaderApi = (): ReaderApiClient => {
  const app = useNuxtApp();
  const cached = readerClientCacheByNuxtApp.get(app);
  if (cached) return cached;
  const client = createReaderApiClient(resolvePublicApiBaseUrl(useRuntimeConfig(), false));
  readerClientCacheByNuxtApp.set(app, client);
  return client;
};

export const extractOrpcErrorCode = (error: unknown): string | undefined => {
  if (error instanceof ORPCError && typeof error.code === 'string') {
    return error.code;
  }
  if (isORPCErrorJson(error)) {
    return error.code;
  }
  if (isRecord(error) && isORPCErrorJson(error.data)) {
    return error.data.code;
  }
  return undefined;
};

export const extractOrpcErrorStatus = (error: unknown): number | undefined => {
  if (error instanceof ResponseError) {
    return error.response.status;
  }
  if (error instanceof ORPCError) {
    if (error.cause instanceof ResponseError) {
      return error.cause.response.status;
    }
    return typeof error.code === 'string' ? resolveErrorStatus(error.code) : undefined;
  }
  if (isORPCErrorJson(error)) {
    return resolveErrorStatus(error.code);
  }
  if (isRecord(error)) {
    if (isORPCErrorJson(error.data)) {
      return resolveErrorStatus(error.data.code);
    }
    if (typeof error.statusCode === 'number' && Number.isFinite(error.statusCode)) {
      return error.statusCode;
    }
    if (typeof error.status === 'number' && Number.isFinite(error.status)) {
      return error.status;
    }
  }
  return undefined;
};

const parsePositiveSeconds = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.max(1, Math.ceil(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (POSITIVE_INT_STRING_RE.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.ceil(parsed);
      }
    }
  }
  return null;
};

export const extractRetryAfterSeconds = (error: unknown): number | null => {
  const dataSource: unknown =
    error instanceof ORPCError
      ? error.data
      : isORPCErrorJson(error)
        ? error.data
        : isRecord(error) && isORPCErrorJson(error.data)
          ? error.data.data
          : undefined;

  if (isRecord(dataSource)) {
    const fromData = parsePositiveSeconds(dataSource.retryAfterSeconds);
    if (fromData !== null) {
      return fromData;
    }
  }

  const responseError =
    error instanceof ResponseError
      ? error
      : error instanceof ORPCError && error.cause instanceof ResponseError
        ? error.cause
        : null;
  if (responseError) {
    const rawHeader = responseError.response.headers['retry-after'];
    const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const fromHeader = parsePositiveSeconds(headerValue);
    if (fromHeader !== null) {
      return fromHeader;
    }
  }

  return null;
};

export const formatRetryAfterMessage = (seconds: number | null): string => {
  if (seconds === null) {
    return '提交过于频繁，请稍后再试。';
  }
  const wait = seconds >= 60 ? `约 ${Math.ceil(seconds / 60)} 分钟` : `${seconds} 秒`;
  return `提交过于频繁，请${wait}后重试。`;
};

import type { StandardUrl } from '@orpc/client';

interface ApiRuntimeConfig {
  apiInternalBaseUrl?: string;
  public: {
    apiBaseUrl?: string;
  };
}

interface ResolvedApiEndpoint {
  origin?: string;
  url: StandardUrl;
}

const DEFAULT_API_BASE_URL = 'http://localhost:3001';
const ABSOLUTE_HTTP_URL_RE = /^https?:\/\//i;
const LEADING_SLASH_RE = /^\/+/;
const TRAILING_SLASH_RE = /\/+$/;

const normalizePath = (rawPath: string): StandardUrl => {
  const withoutLeading = rawPath.replace(LEADING_SLASH_RE, '');
  const withoutTrailing = withoutLeading.replace(TRAILING_SLASH_RE, '');
  return withoutTrailing.length === 0 ? '/' : `/${withoutTrailing}`;
};

export const resolveApiEndpoint = (rawBaseUrl?: string): ResolvedApiEndpoint => {
  const trimmed = rawBaseUrl?.trim() ?? '';
  const target = trimmed.length > 0 ? trimmed : DEFAULT_API_BASE_URL;
  if (ABSOLUTE_HTTP_URL_RE.test(target)) {
    const parsed = new URL(target);
    return {
      origin: parsed.origin,
      url: normalizePath(parsed.pathname),
    };
  }
  return { url: normalizePath(target) };
};

export const resolveApiBaseUrl = (config: ApiRuntimeConfig, isServer: boolean): string => {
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
  return DEFAULT_API_BASE_URL;
};

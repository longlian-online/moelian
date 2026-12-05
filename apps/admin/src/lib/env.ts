import type { StandardUrl } from '@orpc/client';

export interface ApiEndpoint {
  readonly origin?: string;
  readonly url: StandardUrl;
}

const DEFAULT_API_BASE_URL: StandardUrl = '/api';
const ABSOLUTE_HTTP_URL_RE = /^https?:\/\//i;
const LEADING_SLASH_RE = /^\/+/;
const TRAILING_SLASH_RE = /\/+$/;

const normalizePath = (rawPath: string): StandardUrl => {
  const withoutLeading = rawPath.replace(LEADING_SLASH_RE, '');
  const withoutTrailing = withoutLeading.replace(TRAILING_SLASH_RE, '');
  return withoutTrailing.length === 0 ? '/' : `/${withoutTrailing}`;
};

export const resolveApiEndpoint = (rawBaseUrl?: string): ApiEndpoint => {
  const trimmed = rawBaseUrl?.trim() ?? '';
  if (trimmed.length === 0) {
    return { url: DEFAULT_API_BASE_URL };
  }
  if (ABSOLUTE_HTTP_URL_RE.test(trimmed)) {
    const parsed = new URL(trimmed);
    return {
      origin: parsed.origin,
      url: normalizePath(parsed.pathname),
    };
  }
  return { url: normalizePath(trimmed) };
};

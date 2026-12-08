import type { StandardUrl } from '@orpc/client';

export interface ApiEndpoint {
  readonly origin?: string;
  readonly url: StandardUrl;
}

const DEFAULT_API_BASE_URL: StandardUrl = '/api';
export const DEFAULT_DEV_MAIN_SITE_URL = 'http://localhost:3000';
export const DEFAULT_PROD_MAIN_SITE_URL = 'https://moelian.longlian.online';

const ABSOLUTE_HTTP_URL_RE = /^https?:\/\//i;
const LEADING_SLASH_RE = /^\/+/;
const TRAILING_SLASH_RE = /\/+$/;

const normalizePath = (rawPath: string): StandardUrl => {
  const withoutLeading = rawPath.replace(LEADING_SLASH_RE, '');
  const withoutTrailing = withoutLeading.replace(TRAILING_SLASH_RE, '');
  return withoutTrailing.length === 0 ? '/' : `/${withoutTrailing}`;
};

const tryNormalizeHttpUrl = (rawUrl: string): string | null => {
  if (!ABSOLUTE_HTTP_URL_RE.test(rawUrl)) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const normalizedPath = parsed.pathname.replace(TRAILING_SLASH_RE, '');
    return `${parsed.origin}${normalizedPath}`;
  } catch {
    return null;
  }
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

export const resolveMainSiteUrl = (
  rawUrl: string | undefined = import.meta.env.VITE_MAIN_SITE_URL,
  isDev: boolean = import.meta.env.DEV,
): string => {
  const trimmed = rawUrl?.trim() ?? '';
  const normalized = trimmed.length > 0 ? tryNormalizeHttpUrl(trimmed) : null;
  if (normalized !== null) {
    return normalized;
  }
  return isDev ? DEFAULT_DEV_MAIN_SITE_URL : DEFAULT_PROD_MAIN_SITE_URL;
};

export const resolveDevEnvBadge = (
  rawBadge: string | undefined = import.meta.env.VITE_DEV_ENV_BADGE,
  isDev: boolean = import.meta.env.DEV,
): string | null => {
  if (!isDev) {
    return null;
  }
  const trimmed = rawBadge?.trim() ?? '';
  if (trimmed.length === 0 || trimmed.toLowerCase() === 'local') {
    return null;
  }
  return trimmed.toUpperCase();
};

const TRAILING_SLASHES_PATTERN = /\/+$/;

export const DEFAULT_CDN_AUTH_TTL_SECONDS = 14_400;
export const DEFAULT_CDN_URL_REUSE_PERCENT = 50;
const MIN_CDN_AUTH_TTL_SECONDS = 2;
const MIN_CDN_URL_REUSE_PERCENT = 1;
const MAX_CDN_URL_REUSE_PERCENT = 99;
const PERCENT_DIVISOR = 100;

export interface CdnSignerConfigInput {
  enabled: boolean;
  urlPrefix: string;
  authKey: string;
  authTtlSeconds: number;
  urlReusePercent: number;
}

export interface ParsedCdnSignerConfig {
  origin: string;
  basePath: string;
  urlPrefix: string;
  authKey: string;
  reuseWindowSeconds: number;
}

type CdnConfigValidationField =
  | 'CDN_URL_PREFIX'
  | 'CDN_AUTH_KEY'
  | 'CDN_AUTH_TTL_SECONDS'
  | 'CDN_URL_REUSE_PERCENT';

export type CdnConfigValidationResult =
  | { ok: true; value: ParsedCdnSignerConfig }
  | { ok: false; field: CdnConfigValidationField; message: string };

const parseCdnBaseUrl = (
  rawUrlPrefix: string,
): { origin: string; basePath: string; urlPrefix: string } | null => {
  const trimmed = rawUrlPrefix.trim();
  if (trimmed.length === 0 || trimmed.includes('?') || trimmed.includes('#')) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.host.length === 0 ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    return null;
  }
  const basePath = parsed.pathname.replace(TRAILING_SLASHES_PATTERN, '');
  return {
    origin: parsed.origin,
    basePath,
    urlPrefix: trimmed.replace(TRAILING_SLASHES_PATTERN, ''),
  };
};

export const validateCdnSignerConfig = (
  input: Omit<CdnSignerConfigInput, 'enabled'>,
): CdnConfigValidationResult => {
  const parsedUrl = parseCdnBaseUrl(input.urlPrefix);
  if (!parsedUrl) {
    return {
      ok: false,
      field: 'CDN_URL_PREFIX',
      message: '启用 CDN 鉴权时必须配置合法且不含查询参数的绝对 HTTP(S) URL（CDN_URL_PREFIX）',
    };
  }
  const authKey = input.authKey.trim();
  if (authKey.length === 0) {
    return {
      ok: false,
      field: 'CDN_AUTH_KEY',
      message: '启用 CDN 鉴权时必须配置非空鉴权密钥（CDN_AUTH_KEY）',
    };
  }
  if (
    !Number.isSafeInteger(input.authTtlSeconds) ||
    input.authTtlSeconds < MIN_CDN_AUTH_TTL_SECONDS
  ) {
    return {
      ok: false,
      field: 'CDN_AUTH_TTL_SECONDS',
      message: 'CDN 鉴权 TTL（CDN_AUTH_TTL_SECONDS）必须为大于 1 的整数',
    };
  }
  if (
    !Number.isSafeInteger(input.urlReusePercent) ||
    input.urlReusePercent < MIN_CDN_URL_REUSE_PERCENT ||
    input.urlReusePercent > MAX_CDN_URL_REUSE_PERCENT
  ) {
    return {
      ok: false,
      field: 'CDN_URL_REUSE_PERCENT',
      message: 'CDN 复用窗口比例（CDN_URL_REUSE_PERCENT）必须在 1 到 99 之间',
    };
  }
  const reuseWindowSeconds = Math.floor(
    (input.authTtlSeconds * input.urlReusePercent) / PERCENT_DIVISOR,
  );
  if (reuseWindowSeconds <= 0 || reuseWindowSeconds >= input.authTtlSeconds) {
    return {
      ok: false,
      field: 'CDN_URL_REUSE_PERCENT',
      message: 'CDN 复用窗口必须严格大于 0 且小于 CDN_AUTH_TTL_SECONDS',
    };
  }
  return {
    ok: true,
    value: {
      origin: parsedUrl.origin,
      basePath: parsedUrl.basePath,
      urlPrefix: parsedUrl.urlPrefix,
      authKey,
      reuseWindowSeconds,
    },
  };
};

export const parseCdnSignerConfig = (
  input: Omit<CdnSignerConfigInput, 'enabled'>,
): ParsedCdnSignerConfig => {
  const result = validateCdnSignerConfig(input);
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result.value;
};

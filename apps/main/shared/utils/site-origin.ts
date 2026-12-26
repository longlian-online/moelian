const TRAILING_SLASHES_RE = /\/+$/;

export const resolveSiteOrigin = (
  configuredUrl: string | undefined,
  fallbackOrigin: string,
): string => {
  const trimmed = configuredUrl?.trim();
  const raw = trimmed !== undefined && trimmed.length > 0 ? trimmed : fallbackOrigin.trim();
  return raw.replace(TRAILING_SLASHES_RE, '');
};

export const resolveSiteHostname = (origin: string, fallbackHostname: string): string => {
  try {
    return new URL(origin).hostname || fallbackHostname;
  } catch {
    return fallbackHostname;
  }
};

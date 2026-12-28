const parseHttpOrigin = (raw: string | undefined): string => {
  const trimmed = raw?.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : '';
  } catch {
    return '';
  }
};

export const resolveSiteOrigin = (
  configuredUrl: string | undefined,
  fallbackOrigin: string,
): string => parseHttpOrigin(configuredUrl) || parseHttpOrigin(fallbackOrigin);

export const resolveCrossOrigin = (
  rawUrl: string | null | undefined,
  currentOrigin: string,
): string | null => {
  const origin = parseHttpOrigin(rawUrl ?? undefined);
  return origin && origin !== currentOrigin ? origin : null;
};

export const resolveSiteHostname = (origin: string, fallbackHostname: string): string => {
  try {
    return new URL(origin).hostname || fallbackHostname;
  } catch {
    return fallbackHostname;
  }
};

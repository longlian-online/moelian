import { sanitizeReadingGuides, SETTING_KEYS } from '~/lib/preferences';
import type { MainPreferences } from '~/lib/preferences';
import { isReaderThemeKey } from '~/utils/readerTheme';

const LEGACY_PREFERENCE_COOKIE_NAMES = [
  ...SETTING_KEYS,
  'reader-theme',
  'site-theme-seasonal',
  'manga-reading-guides',
] as const;

type LegacyPreferenceCookieName = (typeof LEGACY_PREFERENCE_COOKIE_NAMES)[number];

const LEGACY_COOKIE_NAME_SET = new Set<string>(LEGACY_PREFERENCE_COOKIE_NAMES);

export interface LegacyCookieIo {
  read: () => string;
  expire: (name: string) => void;
}

const browserCookieIo: LegacyCookieIo = {
  read: () => (typeof document === 'undefined' ? '' : document.cookie),
  expire: (name) => {
    if (typeof document === 'undefined') return;
    document.cookie = `${name}=; path=/; max-age=0; samesite=lax`;
  },
};

const safeDecodeCookieValue = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const parseBooleanCookieValue = (value: string): boolean | undefined => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
};

const parseReaderThemeCookieValue = (value: string): string => {
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === 'string') return parsed;
    } catch {
      return value;
    }
  }
  return value;
};

const parseReadingGuidesCookieValue = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

const readLegacyCookies = (rawCookieHeader: string): Map<LegacyPreferenceCookieName, string> => {
  const found = new Map<LegacyPreferenceCookieName, string>();
  if (!rawCookieHeader) return found;

  for (const segment of rawCookieHeader.split(';')) {
    const separatorIndex = segment.indexOf('=');
    if (separatorIndex <= 0) continue;
    const name = segment.slice(0, separatorIndex).trim();
    if (!LEGACY_COOKIE_NAME_SET.has(name)) continue;
    const rawValue = segment.slice(separatorIndex + 1).trim();
    found.set(name as LegacyPreferenceCookieName, safeDecodeCookieValue(rawValue));
  }

  return found;
};

/** 一次性迁出 7 个历史 Path=/ 偏好 Cookie 并以 max-age=0 清退，避免继续随公开请求绕过 CDN。 */
export const consumeLegacyPreferenceCookies = (
  cookieIo: LegacyCookieIo = browserCookieIo,
): Partial<MainPreferences> | null => {
  const legacyCookies = readLegacyCookies(cookieIo.read());
  if (legacyCookies.size === 0) return null;

  const migrated: Partial<MainPreferences> = {};

  for (const key of SETTING_KEYS) {
    const raw = legacyCookies.get(key);
    if (raw === undefined) continue;
    const parsed = parseBooleanCookieValue(raw);
    if (parsed !== undefined) {
      migrated[key] = parsed;
    }
  }

  const rawReaderTheme = legacyCookies.get('reader-theme');
  if (rawReaderTheme !== undefined) {
    const candidate = parseReaderThemeCookieValue(rawReaderTheme);
    if (isReaderThemeKey(candidate)) {
      migrated.readerTheme = candidate;
    }
  }

  const rawSiteTheme = legacyCookies.get('site-theme-seasonal');
  if (rawSiteTheme !== undefined) {
    const parsed = parseBooleanCookieValue(rawSiteTheme);
    if (parsed !== undefined) {
      migrated.siteThemeSeasonal = parsed;
    }
  }

  const rawGuides = legacyCookies.get('manga-reading-guides');
  if (rawGuides !== undefined) {
    const guides = sanitizeReadingGuides(parseReadingGuidesCookieValue(rawGuides));
    if (guides !== undefined) {
      migrated.seenReadingGuides = guides;
    }
  }

  for (const name of legacyCookies.keys()) {
    cookieIo.expire(name);
  }

  return migrated;
};

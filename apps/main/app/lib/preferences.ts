import { MAIN_PREFERENCES_STORAGE_KEY } from '#shared/constants/theme';
import { isReaderThemeKey } from '~/utils/readerTheme';
import type { ReaderThemeKey } from '~/utils/readerTheme';

export { MAIN_PREFERENCES_STORAGE_KEY };

export const SETTING_KEYS = [
  'pageLayout',
  'scrollDirection',
  'readingMode',
  'showEndingTags',
] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];

const READING_GUIDE_MODES = ['vertical', 'horizontal', 'double'] as const;

export type ReadingGuideMode = (typeof READING_GUIDE_MODES)[number];

const READING_GUIDE_MODE_SET = new Set<string>(READING_GUIDE_MODES);

export interface MainPreferences {
  pageLayout: boolean;
  scrollDirection: boolean;
  readingMode: boolean;
  showEndingTags: boolean;
  readerTheme: ReaderThemeKey;
  siteThemeSeasonal: boolean;
  seenReadingGuides: Array<ReadingGuideMode>;
}

const isReadingGuideMode = (value: unknown): value is ReadingGuideMode =>
  typeof value === 'string' && READING_GUIDE_MODE_SET.has(value);

export const sanitizeReadingGuides = (value: unknown): Array<ReadingGuideMode> | undefined => {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<ReadingGuideMode>();
  for (const item of value) {
    if (isReadingGuideMode(item)) {
      seen.add(item);
    }
  }
  return [...seen];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const sanitizeMainPreferences = (raw: unknown): Partial<MainPreferences> => {
  if (!isRecord(raw)) return {};

  const sanitized: Partial<MainPreferences> = {};

  for (const key of SETTING_KEYS) {
    const value = raw[key];
    if (typeof value === 'boolean') {
      sanitized[key] = value;
    }
  }

  if (typeof raw.readerTheme === 'string' && isReaderThemeKey(raw.readerTheme)) {
    sanitized.readerTheme = raw.readerTheme;
  }

  if (typeof raw.siteThemeSeasonal === 'boolean') {
    sanitized.siteThemeSeasonal = raw.siteThemeSeasonal;
  }

  const guides = sanitizeReadingGuides(raw.seenReadingGuides);
  if (guides !== undefined) {
    sanitized.seenReadingGuides = guides;
  }

  return sanitized;
};

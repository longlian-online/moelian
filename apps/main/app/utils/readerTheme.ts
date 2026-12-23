import { DEFAULT_READER_THEME_KEY, READER_THEME_SURFACES } from '#shared/constants/theme';
import type { ReaderThemeKey } from '#shared/constants/theme';

export const READER_THEME_PRESETS = {
  green: {
    name: '清新绿',
    ...READER_THEME_SURFACES.green,
    onBackground: '#1A1A1A',
    primary: '#5c4033',
  },

  white: {
    name: '亮白模式',
    ...READER_THEME_SURFACES.white,
    onBackground: '#212121',
    primary: '#1A1A1A',
  },
  night: {
    name: '夜间模式',
    ...READER_THEME_SURFACES.night,
    onBackground: '#CCCCCC',
    primary: '#9CCC65',
  },

  lilyOrange: {
    name: '百合橘',
    ...READER_THEME_SURFACES.lilyOrange,
    onBackground: '#4E342E',
    primary: '#FF9800',
  },

  eyeCare: {
    name: '护眼模式',
    ...READER_THEME_SURFACES.eyeCare,
    onBackground: '#3A4A3A',
    primary: '#8BC34A',
  },

  sepia: {
    name: '棕褐色',
    ...READER_THEME_SURFACES.sepia,
    onBackground: '#5B4636',
    primary: '#5B4636',
  },

  cherryPink: {
    name: '樱粉',
    ...READER_THEME_SURFACES.cherryPink,
    onBackground: '#4E342E',
    primary: '#E91E63',
  },

  elegantBlue: {
    name: '淡雅蓝',
    ...READER_THEME_SURFACES.elegantBlue,
    onBackground: '#006064',
    primary: '#00BCD4',
  },
};

export { DEFAULT_READER_THEME_KEY };
export type { ReaderThemeKey };

export const isReaderThemeKey = (key: string): key is ReaderThemeKey =>
  Object.hasOwn(READER_THEME_PRESETS, key);

export const resolveReaderThemeSurface = (
  key: string,
): { background: string; colorScheme: 'light' | 'dark' } => {
  const validKey = isReaderThemeKey(key) ? key : DEFAULT_READER_THEME_KEY;
  const preset = READER_THEME_PRESETS[validKey];
  return {
    background: preset.background,
    colorScheme: preset.colorScheme,
  };
};

export const READER_THEME_PRESETS = {
  green: {
    name: '清新绿',
    background: '#effbef',
    onBackground: '#1A1A1A',
    primary: '#5c4033',
    colorScheme: 'light' as const,
  },

  white: {
    name: '亮白模式',
    background: '#FFFFFF',
    onBackground: '#212121',
    primary: '#1A1A1A',
    colorScheme: 'light' as const,
  },
  night: {
    name: '夜间模式',
    background: '#2B2B2B',
    onBackground: '#CCCCCC',
    primary: '#9CCC65',
    colorScheme: 'dark' as const,
  },

  lilyOrange: {
    name: '百合橘',
    background: '#FFF6E5',
    onBackground: '#4E342E',
    primary: '#FF9800',
    colorScheme: 'light' as const,
  },

  eyeCare: {
    name: '护眼模式',
    background: '#EAF0E0',
    onBackground: '#3A4A3A',
    primary: '#8BC34A',
    colorScheme: 'light' as const,
  },

  sepia: {
    name: '棕褐色',
    background: '#EAE4C8',
    onBackground: '#5B4636',
    primary: '#5B4636',
    colorScheme: 'light' as const,
  },

  cherryPink: {
    name: '樱粉',
    background: '#FEE6E6',
    onBackground: '#4E342E',
    primary: '#E91E63',
    colorScheme: 'light' as const,
  },

  elegantBlue: {
    name: '淡雅蓝',
    background: '#E0F7FA',
    onBackground: '#006064',
    primary: '#00BCD4',
    colorScheme: 'light' as const,
  },
};

export type ReaderThemeKey = keyof typeof READER_THEME_PRESETS;

export const DEFAULT_READER_THEME_KEY: ReaderThemeKey = 'green';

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

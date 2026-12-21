const READER_THEME_PRESETS = {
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

const DEFAULT_READER_THEME_KEY: ReaderThemeKey = 'green';
const READER_THEME_STATE_KEY = 'moelian:reader-theme';
const READER_THEME_COOKIE_NAME = 'reader-theme';
const READER_THEME_COOKIE_OPTIONS = {
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax' as const,
};

const isReaderThemeKey = (key: string): key is ReaderThemeKey =>
  Object.hasOwn(READER_THEME_PRESETS, key);

const useReaderThemeState = () =>
  tryUseNuxtApp()
    ? useState<ReaderThemeKey>(READER_THEME_STATE_KEY, () => DEFAULT_READER_THEME_KEY)
    : ref<ReaderThemeKey>(DEFAULT_READER_THEME_KEY);

export const syncReaderThemeFromCookie = () => {
  if (!import.meta.client) return;
  const themeChoice = useReaderThemeState();
  const cookie = useCookie<string | undefined>(READER_THEME_COOKIE_NAME, {
    ...READER_THEME_COOKIE_OPTIONS,
    readonly: true,
  });
  if (typeof cookie.value === 'string' && isReaderThemeKey(cookie.value)) {
    themeChoice.value = cookie.value;
  }
};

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

export const useReaderTheme = () => {
  const theme = useTheme();
  const nuxtApp = tryUseNuxtApp();
  const themeChoice = useReaderThemeState();

  const activateReaderTheme = (key: ReaderThemeKey) => {
    const validKey = isReaderThemeKey(key) ? key : DEFAULT_READER_THEME_KEY;
    const preset = READER_THEME_PRESETS[validKey];
    const themeName = `reader-theme-${validKey}`;

    if (!theme.themes.value[themeName]) {
      const base = theme.themes.value.light;
      if (!base) return;
      theme.themes.value[themeName] = {
        ...base,
        dark: preset.colorScheme === 'dark',
        colors: {
          ...base.colors,
          background: preset.background,
          surface: preset.background,
          onBackground: preset.onBackground,
          primary: preset.primary,
        },
      };
    }
    void theme.change(themeName);
  };

  const applyReaderTheme = (key: ReaderThemeKey) => {
    const validKey = isReaderThemeKey(key) ? key : DEFAULT_READER_THEME_KEY;
    activateReaderTheme(validKey);
    themeChoice.value = validKey;
    if (!import.meta.client) return;
    const write = () => {
      const cookie = useCookie<ReaderThemeKey>(
        READER_THEME_COOKIE_NAME,
        READER_THEME_COOKIE_OPTIONS,
      );
      cookie.value = validKey;
    };
    if (nuxtApp) {
      void nuxtApp.runWithContext(write);
    } else {
      write();
    }
  };

  return {
    themeChoice: readonly(themeChoice),
    activateReaderTheme,
    applyReaderTheme,
    READER_THEME_PRESETS,
  };
};

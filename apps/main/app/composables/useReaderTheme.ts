import { readClientCookie, writeClientCookie } from '~/lib/client-cookie';
import {
  DEFAULT_READER_THEME_KEY,
  isReaderThemeKey,
  READER_THEME_PRESETS,
} from '~/utils/readerTheme';
import type { ReaderThemeKey } from '~/utils/readerTheme';

const READER_THEME_STATE_KEY = 'moelian:reader-theme';
const READER_THEME_COOKIE_NAME = 'reader-theme';

const useReaderThemeState = () =>
  useState<ReaderThemeKey>(READER_THEME_STATE_KEY, () => DEFAULT_READER_THEME_KEY);

export const syncReaderThemeFromCookie = () => {
  if (!import.meta.client) return;
  const themeChoice = useReaderThemeState();
  const saved = readClientCookie<string>(READER_THEME_COOKIE_NAME);
  if (typeof saved === 'string' && isReaderThemeKey(saved)) {
    themeChoice.value = saved;
  }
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
    writeClientCookie(READER_THEME_COOKIE_NAME, validKey, undefined, nuxtApp);
  };

  return {
    themeChoice: readonly(themeChoice),
    activateReaderTheme,
    applyReaderTheme,
    READER_THEME_PRESETS,
  };
};

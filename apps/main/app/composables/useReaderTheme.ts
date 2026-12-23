import {
  DEFAULT_READER_THEME_KEY,
  isReaderThemeKey,
  READER_THEME_PRESETS,
} from '~/utils/readerTheme';
import type { ReaderThemeKey } from '~/utils/readerTheme';

export const useReaderTheme = () => {
  const theme = useTheme();
  const settingsStore = useSettingsStore();
  const themeChoice = computed(() => settingsStore.readerTheme);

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
    settingsStore.setReaderTheme(validKey);
  };

  return {
    themeChoice,
    activateReaderTheme,
    applyReaderTheme,
    READER_THEME_PRESETS,
  };
};

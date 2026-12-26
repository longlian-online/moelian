import type { Ref } from 'vue';

import { consumeLegacyPreferenceCookies } from '~/lib/legacy-preference-cookies';
import { MAIN_PREFERENCES_STORAGE_KEY, sanitizeMainPreferences } from '~/lib/preferences';
import type { ReadingGuideMode, SettingKey } from '~/lib/preferences';
import { DEFAULT_READER_THEME_KEY, isReaderThemeKey } from '~/utils/readerTheme';
import type { ReaderThemeKey } from '~/utils/readerTheme';
import { resolveSiteThemeKey } from '~/utils/siteTheme';

export const useSettingsStore = defineStore(
  'settings',
  () => {
    const pageLayout = ref(false);
    const scrollDirection = ref(false);
    const readingMode = ref(false);
    const showEndingTags = ref(false);
    const readerTheme = ref<ReaderThemeKey>(DEFAULT_READER_THEME_KEY);
    const siteThemeSeasonal = ref(true);
    const seenReadingGuides = ref<Array<ReadingGuideMode>>([]);

    const booleanFields: Record<SettingKey, Ref<boolean>> = {
      pageLayout,
      scrollDirection,
      readingMode,
      showEndingTags,
    };

    const setSetting = (key: SettingKey, value: boolean) => {
      booleanFields[key].value = value;
    };

    const setReaderTheme = (key: ReaderThemeKey) => {
      readerTheme.value = isReaderThemeKey(key) ? key : DEFAULT_READER_THEME_KEY;
    };

    const setSiteThemeSeasonal = (enabled: boolean) => {
      siteThemeSeasonal.value = enabled;
    };

    const markReadingGuideSeen = (mode: ReadingGuideMode) => {
      if (seenReadingGuides.value.includes(mode)) return;
      seenReadingGuides.value = [...seenReadingGuides.value, mode];
    };

    return {
      pageLayout,
      scrollDirection,
      readingMode,
      showEndingTags,
      readerTheme,
      siteThemeSeasonal,
      seenReadingGuides,
      setSetting,
      setReaderTheme,
      setSiteThemeSeasonal,
      markReadingGuideSeen,
    };
  },
  {
    persist: {
      key: MAIN_PREFERENCES_STORAGE_KEY,
      sanitize: sanitizeMainPreferences,
      migrateLegacy: consumeLegacyPreferenceCookies,
      onSync: (state) => {
        if (typeof document === 'undefined') return;
        document.documentElement.dataset.siteTheme = resolveSiteThemeKey(state.siteThemeSeasonal);
      },
    },
  },
);

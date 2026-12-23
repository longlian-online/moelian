import type { SiteThemeConfig, SiteThemeKey } from '~/utils/siteTheme';

export const useSiteTheme = () => {
  const hasSeasonalTheme = ACTIVE_SITE_THEME !== 'default';
  const settingsStore = useSettingsStore();

  const themeKey = computed<SiteThemeKey>(() =>
    hasSeasonalTheme && settingsStore.siteThemeSeasonal ? ACTIVE_SITE_THEME : 'default',
  );
  const themeConfig = computed<SiteThemeConfig>(() => SITE_THEMES[themeKey.value]);
  const isSeasonalActive = computed(() => themeKey.value !== 'default');

  const toggleSeasonalTheme = () => {
    if (!hasSeasonalTheme) return;
    settingsStore.setSiteThemeSeasonal(!settingsStore.siteThemeSeasonal);
  };

  return {
    hasSeasonalTheme,
    isSeasonalActive,
    themeKey,
    themeConfig,
    toggleSeasonalTheme,
  };
};

import type { SiteThemeConfig, SiteThemeKey } from '~/utils/siteTheme';

export const useSiteTheme = () => {
  const hasSeasonalTheme = ACTIVE_SITE_THEME !== 'default';
  const settingsStore = useSettingsStore();

  const themeKey = computed<SiteThemeKey>(() =>
    resolveSiteThemeKey(settingsStore.siteThemeSeasonal),
  );
  const themeConfig = computed<SiteThemeConfig>(() => SITE_THEMES[themeKey.value]);
  const isSeasonalActive = computed(() => themeKey.value !== 'default');

  const toggleSeasonalTheme = () => {
    if (!hasSeasonalTheme) return;
    const next = !settingsStore.siteThemeSeasonal;
    settingsStore.setSiteThemeSeasonal(next);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.siteTheme = resolveSiteThemeKey(next);
    }
  };

  return {
    hasSeasonalTheme,
    isSeasonalActive,
    themeKey,
    themeConfig,
    toggleSeasonalTheme,
  };
};

import type { SiteThemeConfig, SiteThemeKey } from '~/utils/siteTheme';

export const useSiteTheme = () => {
  const hasSeasonalTheme = ACTIVE_SITE_THEME !== 'default';
  const seasonalEnabled = useCookie<boolean>('site-theme-seasonal', {
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
    default: () => true,
  });

  const themeKey = computed<SiteThemeKey>(() =>
    hasSeasonalTheme && seasonalEnabled.value ? ACTIVE_SITE_THEME : 'default',
  );
  const themeConfig = computed<SiteThemeConfig>(() => SITE_THEMES[themeKey.value]);
  const isSeasonalActive = computed(() => themeKey.value !== 'default');

  const toggleSeasonalTheme = () => {
    if (!hasSeasonalTheme) return;
    seasonalEnabled.value = !seasonalEnabled.value;
  };

  return {
    hasSeasonalTheme,
    isSeasonalActive,
    themeKey,
    themeConfig,
    toggleSeasonalTheme,
  };
};

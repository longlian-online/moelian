import { readClientCookie, writeClientCookie } from '~/lib/client-cookie';
import type { SiteThemeConfig, SiteThemeKey } from '~/utils/siteTheme';

const SITE_THEME_SEASONAL_STATE_KEY = 'moelian:site-theme-seasonal';
const SITE_THEME_COOKIE_NAME = 'site-theme-seasonal';

const useSeasonalThemeState = () => useState<boolean>(SITE_THEME_SEASONAL_STATE_KEY, () => true);

export const syncSiteThemeFromCookie = () => {
  if (!import.meta.client) return;
  const seasonalEnabled = useSeasonalThemeState();
  const saved = readClientCookie<boolean>(SITE_THEME_COOKIE_NAME);
  if (typeof saved === 'boolean') {
    seasonalEnabled.value = saved;
  }
};

export const useSiteTheme = () => {
  const hasSeasonalTheme = ACTIVE_SITE_THEME !== 'default';
  const nuxtApp = tryUseNuxtApp();
  const seasonalEnabled = useSeasonalThemeState();

  const themeKey = computed<SiteThemeKey>(() =>
    hasSeasonalTheme && seasonalEnabled.value ? ACTIVE_SITE_THEME : 'default',
  );
  const themeConfig = computed<SiteThemeConfig>(() => SITE_THEMES[themeKey.value]);
  const isSeasonalActive = computed(() => themeKey.value !== 'default');

  const toggleSeasonalTheme = () => {
    if (!hasSeasonalTheme) return;
    const next = !seasonalEnabled.value;
    seasonalEnabled.value = next;
    writeClientCookie(SITE_THEME_COOKIE_NAME, next, undefined, nuxtApp);
  };

  return {
    hasSeasonalTheme,
    isSeasonalActive,
    themeKey,
    themeConfig,
    toggleSeasonalTheme,
  };
};

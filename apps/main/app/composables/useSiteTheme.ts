import type { SiteThemeConfig, SiteThemeKey } from '~/utils/siteTheme';

const SITE_THEME_SEASONAL_STATE_KEY = 'moelian:site-theme-seasonal';
const SITE_THEME_COOKIE_NAME = 'site-theme-seasonal';
const SITE_THEME_COOKIE_OPTIONS = {
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax' as const,
};

const useSeasonalThemeState = () =>
  tryUseNuxtApp() ? useState<boolean>(SITE_THEME_SEASONAL_STATE_KEY, () => true) : ref(true);

export const syncSiteThemeFromCookie = () => {
  if (!import.meta.client) return;
  const seasonalEnabled = useSeasonalThemeState();
  const cookie = useCookie<boolean | undefined>(SITE_THEME_COOKIE_NAME, {
    ...SITE_THEME_COOKIE_OPTIONS,
    readonly: true,
  });
  if (typeof cookie.value === 'boolean') {
    seasonalEnabled.value = cookie.value;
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
    if (!import.meta.client) return;
    const write = () => {
      const cookie = useCookie<boolean>(SITE_THEME_COOKIE_NAME, SITE_THEME_COOKIE_OPTIONS);
      cookie.value = next;
    };
    if (nuxtApp) {
      void nuxtApp.runWithContext(write);
    } else {
      write();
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

const SITE_THEMES = {
  default: {
    logo: '/moelian-logo.png',
    orangeLogo: '/moelian-orange.png',
    ambientEffect: 'none',
    backToTopIcon: 'mdi-arrow-up',
  },
  christmas: {
    logo: '/moelian-logo-Christmas.png',
    orangeLogo: '/moelian-orange-Christmas.png',
    ambientEffect: 'snow',
    backToTopIcon: 'mdi-snowflake',
  },
} as const;

type SiteThemeKey = keyof typeof SITE_THEMES;
type SiteThemeConfig = (typeof SITE_THEMES)[SiteThemeKey];

export const ACTIVE_SITE_THEME: SiteThemeKey = 'christmas';

export const activeSiteTheme: SiteThemeConfig = SITE_THEMES[ACTIVE_SITE_THEME];

export const SITE_THEMES = {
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

export type SiteThemeKey = keyof typeof SITE_THEMES;
export type SiteThemeConfig = (typeof SITE_THEMES)[SiteThemeKey];

const configuredSiteTheme = (): SiteThemeKey => 'christmas';

export const ACTIVE_SITE_THEME: SiteThemeKey = configuredSiteTheme();

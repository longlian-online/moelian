export const SITE_THEMES = {
  default: {
    logo: '/themes/default/logo.webp',
    orangeLogo: '/themes/default/orange.webp',
    ambientEffect: 'none',
    backToTopIcon: 'mdi:arrow-up',
  },
  christmas: {
    logo: '/themes/christmas/logo.webp',
    orangeLogo: '/themes/christmas/orange.webp',
    ambientEffect: 'snow',
    backToTopIcon: 'mdi:snowflake',
  },
} as const;

export type SiteThemeKey = keyof typeof SITE_THEMES;
export type SiteThemeConfig = (typeof SITE_THEMES)[SiteThemeKey];

const configuredSiteTheme = (): SiteThemeKey => 'christmas';

export const ACTIVE_SITE_THEME: SiteThemeKey = configuredSiteTheme();

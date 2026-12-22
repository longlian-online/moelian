import christmasLogo from '~/assets/themes/christmas/logo.webp';
import christmasOrangeLogo from '~/assets/themes/christmas/orange.webp';
import defaultLogo from '~/assets/themes/default/logo.webp';
import defaultOrangeLogo from '~/assets/themes/default/orange.webp';

export const SITE_THEMES = {
  default: {
    logo: defaultLogo,
    orangeLogo: defaultOrangeLogo,
    ambientEffect: 'none',
    backToTopIcon: 'mdi:arrow-up',
  },
  christmas: {
    logo: christmasLogo,
    orangeLogo: christmasOrangeLogo,
    ambientEffect: 'snow',
    backToTopIcon: 'mdi:snowflake',
  },
} as const;

export type SiteThemeKey = keyof typeof SITE_THEMES;
export type SiteThemeConfig = (typeof SITE_THEMES)[SiteThemeKey];

const configuredSiteTheme = (): SiteThemeKey => 'christmas';

export const ACTIVE_SITE_THEME: SiteThemeKey = configuredSiteTheme();

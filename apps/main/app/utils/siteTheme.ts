import { ACTIVE_SITE_THEME, resolveSiteThemeKey } from '#shared/constants/theme';
import type { SiteThemeKey } from '#shared/constants/theme';
import christmasLogo from '~/assets/themes/christmas/logo.webp';
import christmasOrangeLogo from '~/assets/themes/christmas/orange.webp';
import defaultLogo from '~/assets/themes/default/logo.webp';
import defaultOrangeLogo from '~/assets/themes/default/orange.webp';

export const SITE_THEMES = {
  default: {
    logo: defaultLogo,
    orangeLogo: defaultOrangeLogo,
    // TODO(main, 冬季结束后或重新启用季节皮肤前): 将 default.ambientEffect 恢复为 'none'，并同步恢复 SiteThemeAmbient.vue 与 layout.css 的主题限定。
    ambientEffect: 'snow',
    backToTopIcon: 'mdi:arrow-up',
  },
  christmas: {
    logo: christmasLogo,
    orangeLogo: christmasOrangeLogo,
    ambientEffect: 'snow',
    backToTopIcon: 'mdi:snowflake',
  },
} as const;

export type SiteThemeConfig = (typeof SITE_THEMES)[SiteThemeKey];
export { ACTIVE_SITE_THEME, resolveSiteThemeKey };
export type { SiteThemeKey };

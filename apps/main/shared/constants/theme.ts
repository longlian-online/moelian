export const MAIN_PREFERENCES_STORAGE_KEY = 'moelian:main:preferences';
export const THEME_PULL_SWITCH_STORAGE_KEY = 'moelian:theme-pull-switch-x-ratio';
export const THEME_PULL_SWITCH_STYLE_ID = 'moelian-pull-switch-style';

export type SiteThemeKey = 'default' | 'christmas';

const configuredSiteTheme = (): SiteThemeKey => 'christmas';

export const ACTIVE_SITE_THEME: SiteThemeKey = configuredSiteTheme();

export const resolveSiteThemeKey = (seasonalEnabled: boolean): SiteThemeKey =>
  ACTIVE_SITE_THEME !== 'default' && seasonalEnabled ? ACTIVE_SITE_THEME : 'default';

export interface ThemeSurface {
  readonly background: string;
  readonly pageBackground?: string;
  readonly colorScheme: 'light' | 'dark';
}

export const READER_THEME_SURFACES = {
  green: { background: '#effbef', colorScheme: 'light' },
  white: { background: '#FFFFFF', colorScheme: 'light' },
  night: { background: '#2B2B2B', colorScheme: 'dark' },
  lilyOrange: { background: '#FFF6E5', colorScheme: 'light' },
  eyeCare: { background: '#EAF0E0', colorScheme: 'light' },
  sepia: { background: '#EAE4C8', colorScheme: 'light' },
  cherryPink: { background: '#FEE6E6', colorScheme: 'light' },
  elegantBlue: { background: '#E0F7FA', colorScheme: 'light' },
} as const satisfies Record<string, ThemeSurface>;

export type ReaderThemeKey = keyof typeof READER_THEME_SURFACES;

export const DEFAULT_READER_THEME_KEY: ReaderThemeKey = 'green';

export const L2_ROUTE_SURFACES = {
  mangaReader: { background: '#121212', pageBackground: '#121212', colorScheme: 'dark' },
  search: { background: '#f4eee4', pageBackground: '#f9f5ee', colorScheme: 'light' },
  shelf: { background: '#f4eee4', pageBackground: '#f9f5ee', colorScheme: 'light' },
  contact: { background: '#f4eee4', pageBackground: '#fdfaf8', colorScheme: 'light' },
} as const satisfies Record<string, ThemeSurface>;

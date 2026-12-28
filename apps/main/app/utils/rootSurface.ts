import type { RouteLocationNormalizedLoaded, RouteMeta } from 'vue-router';

import { L2_ROUTE_SURFACES } from '#shared/constants/theme';
import { resolveReaderThemeSurface } from '~/utils/readerTheme';

type SiteLayoutClass = NonNullable<RouteMeta['layoutClass']>;

export interface RootSurface {
  background: string;
  pageBackground?: string;
  colorScheme: 'light' | 'dark';
}

export const ROOT_SURFACE_PRESETS = {
  siteDefault: {
    background: '#f4eee4',
    colorScheme: 'light',
  },
  mangaReader: L2_ROUTE_SURFACES.mangaReader,
  notFound: {
    background: '#fdfaf5',
    pageBackground: '#fdfaf5',
    colorScheme: 'light',
  },
  networkError: {
    background: '#fff0f6',
    pageBackground: '#fff0f6',
    colorScheme: 'light',
  },
} as const satisfies Record<string, RootSurface>;

const DEFAULT_PAGE_BG = '#ffffff';

const LAYOUT_CLASS_PAGE_BG: Record<SiteLayoutClass, string> = {
  'bookshelf-layout': '#eee3d3',
  'classify-layout': '#eee3d3',
  'contact-layout': L2_ROUTE_SURFACES.contact.pageBackground,
  'home-layout': '#f4eee4',
  'search-layout': L2_ROUTE_SURFACES.search.pageBackground,
  'shelf-layout': L2_ROUTE_SURFACES.shelf.pageBackground,
};

export const resolveRouteRootSurface = (
  route: Pick<RouteLocationNormalizedLoaded, 'meta'>,
  readerThemeChoice: string,
): RootSurface => {
  const mode = route.meta.readerTheme;
  if (mode === 'manga') {
    return ROOT_SURFACE_PRESETS.mangaReader;
  }
  if (mode === 'novel' || mode === 'setting') {
    const readerSurface = resolveReaderThemeSurface(readerThemeChoice);
    return {
      background: readerSurface.background,
      pageBackground: readerSurface.background,
      colorScheme: readerSurface.colorScheme,
    };
  }
  const pageBackground = route.meta.layoutClass
    ? LAYOUT_CLASS_PAGE_BG[route.meta.layoutClass]
    : DEFAULT_PAGE_BG;
  return {
    ...ROOT_SURFACE_PRESETS.siteDefault,
    pageBackground,
  };
};

export const formatRootSurfaceStyle = (surface: RootSurface): string => {
  const pageBg = surface.pageBackground ?? surface.background;
  return `--moelian-root-bg:${surface.background};--moelian-page-bg:${pageBg};--moelian-color-scheme:${surface.colorScheme};`;
};

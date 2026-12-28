import type { ModuleRuntimeHooks } from 'vuetify-nuxt-module';

type SiteLayoutClass =
  | 'bookshelf-layout'
  | 'classify-layout'
  | 'contact-layout'
  | 'home-layout'
  | 'search-layout'
  | 'shelf-layout';

type ReaderThemeMode = 'manga' | 'novel' | 'setting';

declare module '#app' {
  interface RuntimeNuxtHooks extends ModuleRuntimeHooks {}

  interface PageMeta {
    readerTheme?: ReaderThemeMode;
    hideFooter?: boolean;
    hideDesktopBackToTop?: boolean;
    layoutClass?: SiteLayoutClass;
  }
}

declare module 'vue-router' {
  interface RouteMeta {
    readerTheme?: ReaderThemeMode;
    hideFooter?: boolean;
    hideDesktopBackToTop?: boolean;
    layoutClass?: SiteLayoutClass;
  }
}

declare global {
  interface Window {
    umami?: {
      track: (name: string, data?: Record<string, string | number>) => unknown;
      captureException?: (
        error: Error,
        options: { tags: Record<string, string | number> },
      ) => unknown;
    };
  }
}

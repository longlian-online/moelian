import type { ModuleRuntimeHooks } from 'vuetify-nuxt-module';

type SiteLayoutClass =
  | 'bookshelf-layout'
  | 'classify-layout'
  | 'contact-layout'
  | 'search-layout'
  | 'shelf-layout';

type ReaderThemeMode = 'manga' | 'novel' | 'setting';

declare module '#app' {
  interface RuntimeNuxtHooks extends ModuleRuntimeHooks {}

  interface PageMeta {
    readerTheme?: ReaderThemeMode;
    hideFooter?: boolean;
    layoutClass?: SiteLayoutClass;
  }
}

declare module 'vue-router' {
  interface RouteMeta {
    readerTheme?: ReaderThemeMode;
    hideFooter?: boolean;
    layoutClass?: SiteLayoutClass;
  }
}

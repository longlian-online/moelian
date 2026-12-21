import type { InjectionKey, Ref } from 'vue';
import type { RouteLocationNormalizedLoaded, RouteMeta } from 'vue-router';

type SiteLayoutClass = NonNullable<RouteMeta['layoutClass']>;

export interface RootSurface {
  background: string;
  pageBackground?: string;
  colorScheme: 'light' | 'dark';
}

interface RootSurfaceOverrideEntry {
  owner: symbol;
  surface: RootSurface | null;
}

export const ROOT_SURFACE_PRESETS = {
  siteDefault: {
    background: '#f4eee4',
    colorScheme: 'light',
  },
  mangaReader: {
    background: '#121212',
    pageBackground: '#121212',
    colorScheme: 'dark',
  },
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
  'contact-layout': '#fdfaf8',
  'search-layout': '#f9f5ee',
  'shelf-layout': '#f9f5ee',
};

export const ROOT_SURFACE_OVERRIDES_KEY: InjectionKey<Ref<Array<RootSurfaceOverrideEntry>>> =
  Symbol('moelian-root-surface-overrides');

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

export const useLayoutRootSurface = () => {
  const theme = useTheme();
  const route = useRoute();
  const { activateReaderTheme, themeChoice } = useReaderTheme();
  const surfaceOverrides = ref<Array<RootSurfaceOverrideEntry>>([]);
  provide(ROOT_SURFACE_OVERRIDES_KEY, surfaceOverrides);

  const rootSurface = computed(
    () =>
      surfaceOverrides.value.at(-1)?.surface ?? resolveRouteRootSurface(route, themeChoice.value),
  );

  useHead(() => ({
    htmlAttrs: {
      style: formatRootSurfaceStyle(rootSurface.value),
    },
  }));

  watch(
    [() => route.meta.readerTheme, themeChoice],
    ([mode, choice]) => {
      if (mode === 'novel' || mode === 'setting') {
        activateReaderTheme(choice);
      } else if (mode === 'manga') {
        void theme.change('dark');
      } else {
        void theme.change('light');
      }
    },
    { immediate: true },
  );
};

export const useRootSurfaceOverride = (surface: MaybeRefOrGetter<RootSurface | null>) => {
  const overridesRef = inject(ROOT_SURFACE_OVERRIDES_KEY, null);
  if (!overridesRef) return;

  const owner = Symbol('root-surface-override');

  watch(
    () => toValue(surface),
    (next) => {
      const existingIndex = overridesRef.value.findIndex((entry) => entry.owner === owner);
      if (existingIndex >= 0) {
        const nextEntries = [...overridesRef.value];
        nextEntries[existingIndex] = { owner, surface: next };
        overridesRef.value = nextEntries;
      } else {
        overridesRef.value = [...overridesRef.value, { owner, surface: next }];
      }
    },
    { immediate: true },
  );

  onScopeDispose(() => {
    overridesRef.value = overridesRef.value.filter((entry) => entry.owner !== owner);
  });
};

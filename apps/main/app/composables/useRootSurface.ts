import type { InjectionKey, MaybeRefOrGetter, Ref } from 'vue';

import {
  formatRootSurfaceStyle,
  resolveRouteRootSurface,
  ROOT_SURFACE_PRESETS,
} from '~/utils/rootSurface';
import type { RootSurface } from '~/utils/rootSurface';

interface RootSurfaceOverrideEntry {
  owner: symbol;
  surface: RootSurface | null;
}

export const ROOT_SURFACE_OVERRIDES_KEY: InjectionKey<Ref<Array<RootSurfaceOverrideEntry>>> =
  Symbol('moelian-root-surface-overrides');

export const useLayoutRootSurface = () => {
  const theme = useTheme();
  const route = useRoute();
  const nuxtError = useError();
  const { activateReaderTheme, themeChoice } = useReaderTheme();
  const surfaceOverrides = ref<Array<RootSurfaceOverrideEntry>>([]);
  provide(ROOT_SURFACE_OVERRIDES_KEY, surfaceOverrides);

  const rootSurface = computed<RootSurface>(() => {
    if (nuxtError.value) {
      return {
        ...ROOT_SURFACE_PRESETS.siteDefault,
        pageBackground:
          nuxtError.value.status === 404
            ? ROOT_SURFACE_PRESETS.notFound.background
            : ROOT_SURFACE_PRESETS.networkError.background,
      };
    }
    return (
      surfaceOverrides.value.at(-1)?.surface ?? resolveRouteRootSurface(route, themeChoice.value)
    );
  });

  useHead(() => ({
    htmlAttrs: {
      style: formatRootSurfaceStyle(rootSurface.value),
    },
  }));

  watch(
    [() => (nuxtError.value ? undefined : route.meta.readerTheme), themeChoice],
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

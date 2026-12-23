import type { LocationQuery } from 'vue-router';

const EMPTY_ROUTE_QUERY: Readonly<LocationQuery> = Object.freeze({});

export const useHydratedRouteQuery = () => {
  const route = useRoute();
  const nuxtApp = tryUseNuxtApp();
  const needsDeferredHydration =
    import.meta.server || Boolean(nuxtApp?.isHydrating && nuxtApp.payload.serverRendered);
  const ready = ref(!needsDeferredHydration);

  if (import.meta.client && needsDeferredHydration) {
    onMounted(() => {
      ready.value = true;
    });
  }

  return computed<LocationQuery>(() => (ready.value ? route.query : EMPTY_ROUTE_QUERY));
};

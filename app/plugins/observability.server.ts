import { normalizeNuxtRouteTemplate } from '#shared/routeTemplate';

interface RouterLike {
  currentRoute?: {
    value?: {
      matched?: Array<{ path?: string }>;
    };
  };
}

declare module 'h3' {
  interface H3EventContext {
    nuxtRoute?: string;
  }
}

export default defineNuxtPlugin((nuxtApp) => {
  const event = useRequestEvent();
  if (!event) return;

  const recordMatchedRoute = (markUnmatched = false) => {
    const router = nuxtApp.$router as RouterLike | undefined;
    const matchedPath = router?.currentRoute?.value?.matched?.at(-1)?.path;
    const normalized = normalizeNuxtRouteTemplate(matchedPath);
    if (normalized) {
      event.context.nuxtRoute = normalized;
      return;
    }
    if (markUnmatched && !event.context.nuxtRoute) {
      event.context.nuxtRoute = 'unmatched';
    }
  };

  recordMatchedRoute(false);
  nuxtApp.hook('page:start', () => recordMatchedRoute(false));
  nuxtApp.hook('app:rendered', () => recordMatchedRoute(true));
  nuxtApp.hook('app:error', () => recordMatchedRoute(true));
});

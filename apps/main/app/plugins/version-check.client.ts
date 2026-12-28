import { onAfterHydration } from '~/lib/hydration';
import { setupVersionCheck } from '~/lib/version-check';

const resolveSessionStorage = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    // pass
    return null;
  }
};

export default defineNuxtPlugin((nuxtApp) => {
  if (import.meta.dev || import.meta.test) return;

  const config = useRuntimeConfig();
  const router = useRouter();

  setupVersionCheck({
    currentBuildId: config.app.buildId,
    baseUrl: config.app.baseURL,
    router,
    document,
    location: window.location,
    storage: resolveSessionStorage(),
    afterHydration: (callback) => onAfterHydration(nuxtApp, callback),
    isOnline: () => navigator.onLine,
  });
});

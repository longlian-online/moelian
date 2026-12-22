import { onAfterHydration } from '~/lib/hydration';

export default defineNuxtPlugin((nuxtApp) => {
  onAfterHydration(nuxtApp, () => {
    syncSiteThemeFromCookie();
    syncReaderThemeFromCookie();
    useSettingsStore().syncFromCookies();
  });
});

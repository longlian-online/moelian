import type { Ref } from 'vue';

const SETTING_KEYS = ['pageLayout', 'scrollDirection', 'readingMode', 'showEndingTags'] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];

const SETTINGS_COOKIE_OPTIONS = {
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax' as const,
  decode: (value: string) => value === 'true',
  encode: (value: boolean) => String(value),
};

export const useSettingsStore = defineStore('settings', () => {
  const nuxtApp = tryUseNuxtApp();
  const pageLayout = ref(false);
  const scrollDirection = ref(false);
  const readingMode = ref(false);
  const showEndingTags = ref(false);

  const fields: Record<SettingKey, Ref<boolean>> = {
    pageLayout,
    scrollDirection,
    readingMode,
    showEndingTags,
  };

  let syncing = false;
  let synced = false;

  const persistSetting = (key: SettingKey, value: boolean) => {
    if (!import.meta.client) return;
    const write = () => {
      const cookie = useCookie<boolean>(key, SETTINGS_COOKIE_OPTIONS);
      cookie.value = value;
    };
    if (nuxtApp) {
      void nuxtApp.runWithContext(write);
    } else {
      write();
    }
  };

  if (import.meta.client) {
    for (const key of SETTING_KEYS) {
      watch(
        fields[key],
        (value) => {
          if (syncing) return;
          persistSetting(key, value);
        },
        { flush: 'sync' },
      );
    }
  }

  const syncFromCookies = () => {
    if (!import.meta.client || synced) return;
    synced = true;
    syncing = true;
    try {
      for (const key of SETTING_KEYS) {
        const cookie = useCookie<boolean | undefined>(key, {
          ...SETTINGS_COOKIE_OPTIONS,
          readonly: true,
        });
        if (typeof cookie.value === 'boolean') {
          fields[key].value = cookie.value;
        }
      }
    } finally {
      syncing = false;
    }
  };

  const setSetting = (key: SettingKey, value: boolean) => {
    fields[key].value = value;
  };

  return {
    pageLayout,
    scrollDirection,
    readingMode,
    showEndingTags,
    setSetting,
    syncFromCookies,
  };
});

import type { Ref } from 'vue';

import { readClientCookie, writeClientCookie } from '~/lib/client-cookie';

const SETTING_KEYS = ['pageLayout', 'scrollDirection', 'readingMode', 'showEndingTags'] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];

const BOOLEAN_COOKIE_CODEC = {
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

  if (import.meta.client) {
    for (const key of SETTING_KEYS) {
      watch(
        fields[key],
        (value) => {
          if (syncing) return;
          writeClientCookie(key, value, BOOLEAN_COOKIE_CODEC, nuxtApp);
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
        const saved = readClientCookie<boolean>(key, BOOLEAN_COOKIE_CODEC, nuxtApp);
        if (typeof saved === 'boolean') {
          fields[key].value = saved;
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

import { createPinia, setActivePinia } from 'pinia';
import type { PiniaPlugin } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from 'vue';

import { useSiteTheme } from '~/composables/useSiteTheme';
import { createPiniaPersistPlugin } from '~/lib/pinia-persist';
import type { PersistStorage } from '~/lib/pinia-persist';
import { MAIN_PREFERENCES_STORAGE_KEY } from '~/lib/preferences';
import { ACTIVE_SITE_THEME } from '~/utils/siteTheme';

const installPinia = (...plugins: ReadonlyArray<PiniaPlugin>) => {
  const pinia = createPinia();
  for (const plugin of plugins) {
    pinia.use(plugin);
  }
  createApp({}).use(pinia);
  setActivePinia(pinia);
  return pinia;
};

const createMemoryStorage = (): PersistStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
};

let storage: PersistStorage & { data: Map<string, string> };

beforeEach(() => {
  storage = createMemoryStorage();
  installPinia(createPiniaPersistPlugin({ storage }));
});

describe('useSiteTheme', () => {
  it('默认输出当前激活的季节主题且初始化不写入 localStorage', () => {
    const { hasSeasonalTheme, isSeasonalActive, themeKey } = useSiteTheme();

    expect(hasSeasonalTheme).toBe(ACTIVE_SITE_THEME !== 'default');
    expect(themeKey.value).toBe(ACTIVE_SITE_THEME);
    expect(isSeasonalActive.value).toBe(ACTIVE_SITE_THEME !== 'default');
    expect(storage.data.size).toBe(0);
  });

  it('水合后从 localStorage 恢复关闭季节主题的偏好，水合前保持默认主题', () => {
    storage.data.set(MAIN_PREFERENCES_STORAGE_KEY, JSON.stringify({ siteThemeSeasonal: false }));

    let flushHydration: (() => void) | undefined;
    installPinia(
      createPiniaPersistPlugin({
        storage,
        scheduleHydrate: (callback) => {
          flushHydration = callback;
        },
      }),
    );

    const { isSeasonalActive, themeKey } = useSiteTheme();
    expect(isSeasonalActive.value).toBe(ACTIVE_SITE_THEME !== 'default');

    flushHydration?.();

    expect(isSeasonalActive.value).toBe(false);
    expect(themeKey.value).toBe('default');
  });

  it('切换季节主题时更新状态并持久化至 localStorage', () => {
    const { isSeasonalActive, toggleSeasonalTheme } = useSiteTheme();

    toggleSeasonalTheme();

    expect(isSeasonalActive.value).toBe(false);
    expect(JSON.parse(storage.data.get(MAIN_PREFERENCES_STORAGE_KEY) ?? '{}')).toMatchObject({
      siteThemeSeasonal: false,
    });

    toggleSeasonalTheme();

    expect(isSeasonalActive.value).toBe(true);
    expect(JSON.parse(storage.data.get(MAIN_PREFERENCES_STORAGE_KEY) ?? '{}')).toMatchObject({
      siteThemeSeasonal: true,
    });
  });
});

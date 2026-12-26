import { createPinia, setActivePinia } from 'pinia';
import type { PiniaPlugin } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, isReadonly, ref } from 'vue';
import type { Ref } from 'vue';

import { useReaderTheme } from '~/composables/useReaderTheme';
import { createPiniaPersistPlugin } from '~/lib/pinia-persist';
import type { PersistStorage } from '~/lib/pinia-persist';
import { MAIN_PREFERENCES_STORAGE_KEY } from '~/lib/preferences';
import type { ReaderThemeKey } from '~/utils/readerTheme';

const installPinia = (...plugins: ReadonlyArray<PiniaPlugin>) => {
  const pinia = createPinia();
  for (const plugin of plugins) {
    pinia.use(plugin);
  }
  createApp({}).use(pinia);
  setActivePinia(pinia);
  return pinia;
};

const mocks = vi.hoisted(() => ({
  changeTheme: vi.fn<(name: string) => void>(),
  themes: null as Ref<Record<string, { dark: boolean; colors: Record<string, string> }>> | null,
}));

vi.mock('vuetify', () => ({
  useTheme: () => ({
    themes: mocks.themes,
    change: mocks.changeTheme,
  }),
}));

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

  mocks.themes = ref({
    light: {
      dark: false,
      colors: {
        background: '#ffffff',
        surface: '#ffffff',
        onBackground: '#111111',
        primary: '#000000',
      },
    },
  });
  mocks.changeTheme.mockReset();
});

describe('useReaderTheme', () => {
  it('默认返回只读主题 green，且初始化不写入 localStorage', () => {
    const { themeChoice } = useReaderTheme();

    expect(isReadonly(themeChoice)).toBe(true);
    expect(themeChoice.value).toBe('green');
    expect(storage.data.size).toBe(0);
  });

  it('从持久化偏好恢复合法预设并忽略非法主题值', () => {
    storage.data.set(MAIN_PREFERENCES_STORAGE_KEY, JSON.stringify({ readerTheme: 'night' }));
    installPinia(createPiniaPersistPlugin({ storage }));

    expect(useReaderTheme().themeChoice.value).toBe('night');

    storage.data.set(
      MAIN_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ readerTheme: 'invalid-theme' }),
    );
    installPinia(createPiniaPersistPlugin({ storage }));

    expect(useReaderTheme().themeChoice.value).toBe('green');
  });

  it('activateReaderTheme 仅切换 Vuetify 主题不持久化，applyReaderTheme 更新 Store 并持久化', () => {
    const { themeChoice, activateReaderTheme, applyReaderTheme } = useReaderTheme();

    activateReaderTheme('sepia');
    expect(mocks.changeTheme).toHaveBeenCalledWith('reader-theme-sepia');
    expect(themeChoice.value).toBe('green');
    expect(storage.data.size).toBe(0);

    applyReaderTheme('night');
    expect(mocks.changeTheme).toHaveBeenCalledWith('reader-theme-night');
    expect(themeChoice.value).toBe('night');
    expect(JSON.parse(storage.data.get(MAIN_PREFERENCES_STORAGE_KEY) ?? '{}')).toMatchObject({
      readerTheme: 'night',
    });

    applyReaderTheme('unknown' as ReaderThemeKey);
    expect(themeChoice.value).toBe('green');
  });
});

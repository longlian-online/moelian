import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isReadonly, ref } from 'vue';
import type { Ref } from 'vue';

import { syncReaderThemeFromCookie, useReaderTheme } from '~/composables/useReaderTheme';
import type { ReaderThemeKey } from '~/composables/useReaderTheme';

const mocks = vi.hoisted(() => ({
  useState: vi.fn<(key: string, init: () => ReaderThemeKey) => Ref<ReaderThemeKey>>(),
  useCookie: vi.fn<(name: string, opts?: Record<string, unknown>) => Ref<string | undefined>>(),
  tryUseNuxtApp: vi.fn<() => { runWithContext: <T>(fn: () => T) => T } | null>(),
  changeTheme: vi.fn<(name: string) => void>(),
  themes: null as Ref<Record<string, { dark: boolean; colors: Record<string, string> }>> | null,
}));

vi.mock('#app/composables/state', () => ({ useState: mocks.useState }));
vi.mock('#app/composables/cookie', () => ({ useCookie: mocks.useCookie }));
vi.mock('#app/nuxt', () => ({ tryUseNuxtApp: mocks.tryUseNuxtApp }));
vi.mock('vuetify', () => ({
  useTheme: () => ({
    themes: mocks.themes,
    change: mocks.changeTheme,
  }),
}));

let stateStore: Map<string, Ref<ReaderThemeKey>>;
let cookieJar: Map<string, Ref<string | undefined>>;

beforeEach(() => {
  stateStore = new Map();
  cookieJar = new Map();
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
  mocks.tryUseNuxtApp.mockReset().mockReturnValue({
    runWithContext: (fn) => fn(),
  });
  mocks.useState.mockReset().mockImplementation((key, init) => {
    let state = stateStore.get(key);
    if (!state) {
      state = ref(init());
      stateStore.set(key, state);
    }
    return state;
  });
  mocks.useCookie.mockReset().mockImplementation((name) => {
    let cookie = cookieJar.get(name);
    if (!cookie) {
      cookie = ref<string | undefined>(undefined);
      cookieJar.set(name, cookie);
    }
    return cookie;
  });
});

describe('useReaderTheme', () => {
  it('初始化不调用 useCookie，返回只读默认主题 green', () => {
    const { themeChoice } = useReaderTheme();

    expect(mocks.useCookie).not.toHaveBeenCalled();
    expect(isReadonly(themeChoice)).toBe(true);
    expect(themeChoice.value).toBe('green');
  });

  it('syncReaderThemeFromCookie 只读恢复合法预设并忽略非法值', () => {
    cookieJar.set('reader-theme', ref<string | undefined>('night'));
    const { themeChoice } = useReaderTheme();

    syncReaderThemeFromCookie();
    expect(mocks.useCookie).toHaveBeenCalledWith(
      'reader-theme',
      expect.objectContaining({ readonly: true }),
    );
    expect(themeChoice.value).toBe('night');

    cookieJar.set('reader-theme', ref<string | undefined>('invalid-theme'));
    syncReaderThemeFromCookie();
    expect(themeChoice.value).toBe('night');
  });

  it('activateReaderTheme 仅切换 Vuetify 主题不写 Cookie，applyReaderTheme 同步写回 Cookie', () => {
    const { themeChoice, activateReaderTheme, applyReaderTheme } = useReaderTheme();

    activateReaderTheme('sepia');
    expect(mocks.changeTheme).toHaveBeenCalledWith('reader-theme-sepia');
    expect(mocks.useCookie).not.toHaveBeenCalled();
    expect(themeChoice.value).toBe('green');

    applyReaderTheme('night');
    expect(mocks.changeTheme).toHaveBeenCalledWith('reader-theme-night');
    expect(themeChoice.value).toBe('night');
    expect(cookieJar.get('reader-theme')?.value).toBe('night');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { Ref } from 'vue';

import { syncSiteThemeFromCookie, useSiteTheme } from '~/composables/useSiteTheme';
import { ACTIVE_SITE_THEME } from '~/utils/siteTheme';

const nuxt = vi.hoisted(() => ({
  useState: vi.fn<(key: string, init: () => boolean) => Ref<boolean>>(),
  useCookie: vi.fn<(name: string, opts?: Record<string, unknown>) => Ref<boolean | undefined>>(),
  tryUseNuxtApp: vi.fn<() => { runWithContext: <T>(fn: () => T) => T } | null>(),
}));

vi.mock('#app/composables/state', () => ({ useState: nuxt.useState }));
vi.mock('#app/composables/cookie', () => ({ useCookie: nuxt.useCookie }));
vi.mock('#app/nuxt', () => ({ tryUseNuxtApp: nuxt.tryUseNuxtApp }));

let stateStore: Map<string, Ref<boolean>>;
let cookieJar: Map<string, Ref<boolean | undefined>>;

beforeEach(() => {
  stateStore = new Map();
  cookieJar = new Map();
  nuxt.tryUseNuxtApp.mockReset().mockReturnValue({
    runWithContext: (fn) => fn(),
  });
  nuxt.useState.mockReset().mockImplementation((key, init) => {
    let state = stateStore.get(key);
    if (!state) {
      state = ref(init());
      stateStore.set(key, state);
    }
    return state;
  });
  nuxt.useCookie.mockReset().mockImplementation((name) => {
    let cookie = cookieJar.get(name);
    if (!cookie) {
      cookie = ref<boolean | undefined>(undefined);
      cookieJar.set(name, cookie);
    }
    return cookie;
  });
});

describe('useSiteTheme', () => {
  it('初始化不读取也不写入 Cookie，默认输出激活的季节主题', () => {
    const { hasSeasonalTheme, isSeasonalActive, themeKey } = useSiteTheme();

    expect(nuxt.useCookie).not.toHaveBeenCalled();
    expect(hasSeasonalTheme).toBe(ACTIVE_SITE_THEME !== 'default');
    expect(themeKey.value).toBe(ACTIVE_SITE_THEME);
    expect(isSeasonalActive.value).toBe(ACTIVE_SITE_THEME !== 'default');
  });

  it('客户端水合后同步既有 site-theme-seasonal Cookie 且仅只读读取', () => {
    cookieJar.set('site-theme-seasonal', ref<boolean | undefined>(false));
    const { isSeasonalActive, themeKey } = useSiteTheme();

    syncSiteThemeFromCookie();

    expect(nuxt.useCookie).toHaveBeenCalledWith(
      'site-theme-seasonal',
      expect.objectContaining({ readonly: true }),
    );
    expect(isSeasonalActive.value).toBe(false);
    expect(themeKey.value).toBe('default');
  });

  it('切换季节主题时更新状态并写回 site-theme-seasonal Cookie', () => {
    const { isSeasonalActive, toggleSeasonalTheme } = useSiteTheme();

    toggleSeasonalTheme();

    expect(isSeasonalActive.value).toBe(false);
    expect(cookieJar.get('site-theme-seasonal')?.value).toBe(false);

    toggleSeasonalTheme();

    expect(isSeasonalActive.value).toBe(true);
    expect(cookieJar.get('site-theme-seasonal')?.value).toBe(true);
  });
});

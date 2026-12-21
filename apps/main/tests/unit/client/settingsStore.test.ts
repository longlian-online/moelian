import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { Ref } from 'vue';

import { useSettingsStore } from '~/stores/settings';

const nuxt = vi.hoisted(() => ({
  useCookie: vi.fn<(name: string, opts?: Record<string, unknown>) => Ref<boolean | undefined>>(),
  tryUseNuxtApp: vi.fn<() => null>(),
}));

vi.mock('#app/composables/cookie', () => ({ useCookie: nuxt.useCookie }));
vi.mock('#app/nuxt', () => ({ tryUseNuxtApp: nuxt.tryUseNuxtApp }));

let cookieJar: Map<string, Ref<boolean | undefined>>;
let writeCalls: Array<{ name: string; readonly: boolean }>;

beforeEach(() => {
  setActivePinia(createPinia());
  cookieJar = new Map();
  writeCalls = [];
  nuxt.tryUseNuxtApp.mockReset().mockReturnValue(null);
  nuxt.useCookie.mockReset().mockImplementation((name, opts) => {
    writeCalls.push({ name, readonly: Boolean(opts?.readonly) });
    let cookie = cookieJar.get(name);
    if (!cookie) {
      cookie = ref<boolean | undefined>(undefined);
      cookieJar.set(name, cookie);
    }
    return cookie;
  });
});

describe('useSettingsStore', () => {
  it('初始化不调用 useCookie，全部开关确定默认为 false', () => {
    const store = useSettingsStore();

    expect(nuxt.useCookie).not.toHaveBeenCalled();
    expect(store.pageLayout).toBe(false);
    expect(store.scrollDirection).toBe(false);
    expect(store.readingMode).toBe(false);
    expect(store.showEndingTags).toBe(false);
  });

  it('syncFromCookies 只读恢复既有 Cookie 偏好且不触发回写', () => {
    cookieJar.set('pageLayout', ref<boolean | undefined>(true));
    cookieJar.set('showEndingTags', ref<boolean | undefined>(true));
    const store = useSettingsStore();

    store.syncFromCookies();

    expect(store.pageLayout).toBe(true);
    expect(store.scrollDirection).toBe(false);
    expect(store.readingMode).toBe(false);
    expect(store.showEndingTags).toBe(true);
    expect(writeCalls.every((entry) => entry.readonly)).toBe(true);
  });

  it('通过 setSetting 或直接修改字段时写回对应同名 Cookie', () => {
    const store = useSettingsStore();

    store.setSetting('readingMode', true);
    store.showEndingTags = true;

    expect(cookieJar.get('readingMode')?.value).toBe(true);
    expect(cookieJar.get('showEndingTags')?.value).toBe(true);
    expect(writeCalls).toContainEqual({ name: 'readingMode', readonly: false });
    expect(writeCalls).toContainEqual({ name: 'showEndingTags', readonly: false });
  });
});

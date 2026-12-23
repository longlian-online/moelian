import { createPinia, setActivePinia } from 'pinia';
import type { PiniaPlugin } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from 'vue';

import { consumeLegacyPreferenceCookies } from '~/lib/legacy-preference-cookies';
import { createPiniaPersistPlugin } from '~/lib/pinia-persist';
import type { PersistStorage } from '~/lib/pinia-persist';
import { MAIN_PREFERENCES_STORAGE_KEY } from '~/lib/preferences';
import { useSettingsStore } from '~/stores/settings';

const installPinia = (...plugins: ReadonlyArray<PiniaPlugin>) => {
  const pinia = createPinia();
  for (const plugin of plugins) {
    pinia.use(plugin);
  }
  createApp({}).use(pinia);
  setActivePinia(pinia);
  return pinia;
};

const createMemoryStorage = (): PersistStorage & {
  data: Map<string, string>;
  setItemSpy: ReturnType<typeof vi.fn<(key: string, value: string) => void>>;
} => {
  const data = new Map<string, string>();
  const setItemSpy = vi.fn<(key: string, value: string) => void>((key, value) => {
    data.set(key, value);
  });
  return {
    data,
    setItemSpy,
    getItem: (key) => data.get(key) ?? null,
    setItem: setItemSpy,
  };
};

beforeEach(() => {
  installPinia();
});

describe('useSettingsStore 与 pinia-persist', () => {
  it('无持久化插件（SSR 阶段）初始化返回确定性默认值，覆盖全量 7 项偏好', () => {
    const store = useSettingsStore();

    expect(store.pageLayout).toBe(false);
    expect(store.scrollDirection).toBe(false);
    expect(store.readingMode).toBe(false);
    expect(store.showEndingTags).toBe(false);
    expect(store.readerTheme).toBe('green');
    expect(store.siteThemeSeasonal).toBe(true);
    expect(store.seenReadingGuides).toEqual([]);
  });

  it('水合前保持 SSR 默认值，水合后按白名单校验恢复 localStorage 且不触发无谓回写', () => {
    const storage = createMemoryStorage();
    storage.data.set(
      MAIN_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        pageLayout: true,
        showEndingTags: true,
        readerTheme: 'night',
        siteThemeSeasonal: false,
        seenReadingGuides: ['vertical', 'invalid-mode', 'vertical', 'double'],
        unknownField: 'ignored',
      }),
    );

    let flushHydration: (() => void) | undefined;
    installPinia(
      createPiniaPersistPlugin({
        storage,
        scheduleHydrate: (callback) => {
          flushHydration = callback;
        },
      }),
    );

    const store = useSettingsStore();
    expect(store.pageLayout).toBe(false);
    expect(store.readerTheme).toBe('green');
    expect(store.siteThemeSeasonal).toBe(true);

    flushHydration?.();

    expect(store.pageLayout).toBe(true);
    expect(store.scrollDirection).toBe(false);
    expect(store.readingMode).toBe(false);
    expect(store.showEndingTags).toBe(true);
    expect(store.readerTheme).toBe('night');
    expect(store.siteThemeSeasonal).toBe(false);
    expect(store.seenReadingGuides).toEqual(['vertical', 'double']);
    expect(storage.setItemSpy).not.toHaveBeenCalled();
  });

  it('水合后修改偏好字段会同步写入单一 localStorage 键，并对已读引导做去重', () => {
    const storage = createMemoryStorage();
    installPinia(createPiniaPersistPlugin({ storage }));

    const store = useSettingsStore();
    store.setSetting('readingMode', true);
    store.showEndingTags = true;
    store.setReaderTheme('sepia');
    store.setSiteThemeSeasonal(false);
    store.markReadingGuideSeen('vertical');
    store.markReadingGuideSeen('vertical');
    store.markReadingGuideSeen('double');

    const persisted: unknown = JSON.parse(storage.data.get(MAIN_PREFERENCES_STORAGE_KEY) ?? '{}');
    expect(persisted).toEqual({
      pageLayout: false,
      scrollDirection: false,
      readingMode: true,
      showEndingTags: true,
      readerTheme: 'sepia',
      siteThemeSeasonal: false,
      seenReadingGuides: ['vertical', 'double'],
    });
  });

  it('存储损坏或配额异常时静默兜底而不阻断当前页交互', () => {
    const brokenStorage: PersistStorage = {
      getItem: () => '{broken-json',
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    installPinia(createPiniaPersistPlugin({ storage: brokenStorage }));

    const store = useSettingsStore();
    expect(store.pageLayout).toBe(false);
    expect(() => store.setSetting('pageLayout', true)).not.toThrow();
    expect(store.pageLayout).toBe(true);
  });
});

describe('consumeLegacyPreferenceCookies 历史偏好 Cookie 一次性迁出与清退', () => {
  it('仅提取并清退 7 个白名单旧偏好 Cookie，不触碰无关 Cookie 并过滤非法值', () => {
    const expired: Array<string> = [];
    const encodedGuides = encodeURIComponent(JSON.stringify(['horizontal', 'bogus', 'horizontal']));
    const rawCookie = [
      'unrelated_cookie=keep-me',
      'pageLayout=true',
      'scrollDirection=false',
      'readingMode=not-a-bool',
      'showEndingTags=true',
      'reader-theme=night',
      'site-theme-seasonal=false',
      `manga-reading-guides=${encodedGuides}`,
    ].join('; ');

    const migrated = consumeLegacyPreferenceCookies({
      read: () => rawCookie,
      expire: (name) => expired.push(name),
    });

    expect(migrated).toEqual({
      pageLayout: true,
      scrollDirection: false,
      showEndingTags: true,
      readerTheme: 'night',
      siteThemeSeasonal: false,
      seenReadingGuides: ['horizontal'],
    });
    expect(expired).toEqual([
      'pageLayout',
      'scrollDirection',
      'readingMode',
      'showEndingTags',
      'reader-theme',
      'site-theme-seasonal',
      'manga-reading-guides',
    ]);
  });

  it('不存在旧偏好 Cookie 时直接返回 null 且零清退写操作', () => {
    const expire = vi.fn<(name: string) => void>();

    const migrated = consumeLegacyPreferenceCookies({
      read: () => 'foo=bar; baz=qux',
      expire,
    });

    expect(migrated).toBeNull();
    expect(expire).not.toHaveBeenCalled();
  });

  it('已有 localStorage 键的字段优先级高于迁出的旧偏好，同时迁入缺失字段并回写新键', () => {
    const expired: Array<string> = [];
    const mergeStorage = createMemoryStorage();
    mergeStorage.data.set(
      MAIN_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        readerTheme: 'sepia',
        pageLayout: false,
      }),
    );
    installPinia(
      ({ options }) => {
        if (options.persist) {
          options.persist = {
            ...options.persist,
            migrateLegacy: () =>
              consumeLegacyPreferenceCookies({
                read: () => 'pageLayout=true; showEndingTags=true; reader-theme=night',
                expire: (name) => expired.push(name),
              }),
          };
        }
      },
      createPiniaPersistPlugin({ storage: mergeStorage }),
    );

    const store = useSettingsStore();

    expect(store.readerTheme).toBe('sepia');
    expect(store.pageLayout).toBe(false);
    expect(store.showEndingTags).toBe(true);
    expect(expired).toEqual(['pageLayout', 'showEndingTags', 'reader-theme']);
    expect(JSON.parse(mergeStorage.data.get(MAIN_PREFERENCES_STORAGE_KEY) ?? '{}')).toMatchObject({
      readerTheme: 'sepia',
      pageLayout: false,
      showEndingTags: true,
    });
  });
});

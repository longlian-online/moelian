import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import {
  ACTIVE_SITE_THEME,
  L2_ROUTE_SURFACES,
  MAIN_PREFERENCES_STORAGE_KEY,
  READER_THEME_SURFACES,
  THEME_PULL_SWITCH_STORAGE_KEY,
  THEME_PULL_SWITCH_STYLE_ID,
} from '#shared/constants/theme';
import { buildThemeBootScript } from '#shared/utils/theme-boot';

interface MockBootEnv {
  dataset: Record<string, string>;
  styleVars: Map<string, string>;
  styles: Map<string, { id: string; textContent: string }>;
}

const runThemeBoot = (options: {
  pathname: string;
  storage?: Record<string, string>;
  throwOnStorage?: boolean;
}): MockBootEnv => {
  const dataset: Record<string, string> = {};
  const styleVars = new Map<string, string>();
  const styles = new Map<string, { id: string; textContent: string }>();
  const data = new Map(Object.entries(options.storage ?? {}));

  const mockDocument = {
    documentElement: {
      dataset,
      style: {
        setProperty: (name: string, value: string) => {
          styleVars.set(name, value);
        },
      },
    },
    head: {
      appendChild: (node: { id: string; textContent: string }) => {
        styles.set(node.id, node);
      },
    },
    getElementById: (id: string) => styles.get(id) ?? null,
    createElement: () => ({ id: '', textContent: '' }),
  };

  const mockWindow = {
    localStorage: {
      getItem: (key: string) => {
        if (options.throwOnStorage) throw new Error('SecurityError');
        return data.get(key) ?? null;
      },
    },
  };

  runInNewContext(buildThemeBootScript(), {
    document: mockDocument,
    window: mockWindow,
    location: { pathname: options.pathname },
  });

  return { dataset, styleVars, styles };
};

describe('buildThemeBootScript 首帧同步引导脚本', () => {
  it('空存储访问 L1 公开页时启用当前激活季节主题，不覆写 L1 根画布底色', () => {
    const env = runThemeBoot({ pathname: '/manga' });

    expect(env.dataset.siteTheme).toBe(ACTIVE_SITE_THEME);
    expect(env.dataset.pullSwitchPositioned).toBeUndefined();
    expect(env.styles.size).toBe(0);
    expect(env.styleVars.size).toBe(0);
  });

  it('已关闭季节主题时首帧直接写入 data-site-theme=default', () => {
    const env = runThemeBoot({
      pathname: '/manga',
      storage: {
        [MAIN_PREFERENCES_STORAGE_KEY]: JSON.stringify({ siteThemeSeasonal: false }),
      },
    });

    expect(env.dataset.siteTheme).toBe('default');
  });

  it('恢复合法拉绳水平比例到独立 style 标签并过滤越界或非法值', () => {
    const valid = runThemeBoot({
      pathname: '/manga',
      storage: { [THEME_PULL_SWITCH_STORAGE_KEY]: '0.75' },
    });
    expect(valid.dataset.pullSwitchPositioned).toBe('1');
    expect(valid.styles.get(THEME_PULL_SWITCH_STYLE_ID)?.textContent).toBe(
      ':root{--moelian-pull-switch-x-ratio:0.7500}',
    );

    const outOfRange = runThemeBoot({
      pathname: '/manga',
      storage: { [THEME_PULL_SWITCH_STORAGE_KEY]: '1.5' },
    });
    expect(outOfRange.dataset.pullSwitchPositioned).toBeUndefined();
    expect(outOfRange.styles.size).toBe(0);

    const invalid = runThemeBoot({
      pathname: '/manga',
      storage: { [THEME_PULL_SWITCH_STORAGE_KEY]: 'not-a-number' },
    });
    expect(invalid.dataset.pullSwitchPositioned).toBeUndefined();
  });

  it('L2 漫画阅读页首帧直接写入深黑底色，消除直访闪白', () => {
    const env = runThemeBoot({ pathname: '/manga/chapter/42' });

    expect(env.styleVars.get('--moelian-root-bg')).toBe(L2_ROUTE_SURFACES.mangaReader.background);
    expect(env.styleVars.get('--moelian-page-bg')).toBe(
      L2_ROUTE_SURFACES.mangaReader.pageBackground,
    );
    expect(env.styleVars.get('--moelian-color-scheme')).toBe('dark');
  });

  it('L2 小说阅读页与设置页按 readerTheme 恢复首帧底色，非法值回退默认清新绿', () => {
    const nightEnv = runThemeBoot({
      pathname: '/novel/chapter/10',
      storage: {
        [MAIN_PREFERENCES_STORAGE_KEY]: JSON.stringify({ readerTheme: 'night' }),
      },
    });
    expect(nightEnv.styleVars.get('--moelian-root-bg')).toBe(
      READER_THEME_SURFACES.night.background,
    );
    expect(nightEnv.styleVars.get('--moelian-page-bg')).toBe(
      READER_THEME_SURFACES.night.background,
    );
    expect(nightEnv.styleVars.get('--moelian-color-scheme')).toBe('dark');

    const fallbackEnv = runThemeBoot({
      pathname: '/setting',
      storage: {
        [MAIN_PREFERENCES_STORAGE_KEY]: JSON.stringify({ readerTheme: 'unknown-theme' }),
      },
    });
    expect(fallbackEnv.styleVars.get('--moelian-root-bg')).toBe(
      READER_THEME_SURFACES.green.background,
    );
    expect(fallbackEnv.styleVars.get('--moelian-color-scheme')).toBe('light');
  });

  it('L2 搜索、书架与反馈页首帧写入各自暖纸底色', () => {
    const shelfEnv = runThemeBoot({ pathname: '/shelf' });
    expect(shelfEnv.styleVars.get('--moelian-page-bg')).toBe(
      L2_ROUTE_SURFACES.shelf.pageBackground,
    );

    const contactEnv = runThemeBoot({ pathname: '/contact/' });
    expect(contactEnv.styleVars.get('--moelian-page-bg')).toBe(
      L2_ROUTE_SURFACES.contact.pageBackground,
    );
  });

  it('localStorage 损坏或隐私模式抛错时静默兜底而不中断首帧解析', () => {
    expect(() =>
      runThemeBoot({
        pathname: '/manga',
        storage: { [MAIN_PREFERENCES_STORAGE_KEY]: '{broken-json' },
      }),
    ).not.toThrow();

    expect(() =>
      runThemeBoot({
        pathname: '/novel/chapter/1',
        throwOnStorage: true,
      }),
    ).not.toThrow();
  });
});

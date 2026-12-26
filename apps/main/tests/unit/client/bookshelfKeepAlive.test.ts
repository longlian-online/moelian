import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'vue/compiler-sfc';

import type { PublicTagItem } from '@moelian/contracts/public';
import { usePublicTags } from '~/composables/usePublicTags';

interface CapturedAsyncDataOptions {
  lazy?: boolean;
  getCachedData?: (
    key: string,
    nuxtApp: {
      payload: { data: Record<string, unknown> };
      static: { data: Record<string, unknown> };
    },
    context: { cause: 'initial' | 'refresh:hook' | 'refresh:manual' | 'watch' },
  ) => unknown;
}

const mocks = vi.hoisted(() => ({
  useAsyncData:
    vi.fn<(key: string, handler: () => unknown, options?: CapturedAsyncDataOptions) => unknown>(),
  listAll: vi.fn<() => Promise<Array<PublicTagItem>>>(),
}));

vi.mock('#app/composables/asyncData', () => ({
  useAsyncData: mocks.useAsyncData,
}));
vi.mock('~/composables/usePublicApi', () => ({
  usePublicApi: () => ({ tags: { listAll: mocks.listAll } }),
}));

const APP_DIR = resolve(import.meta.dirname, '../../../app');

beforeEach(() => {
  mocks.useAsyncData.mockReset();
  mocks.listAll.mockReset();
});

describe('书架首页 KeepAlive 与标签缓存契约', () => {
  it('漫画与小说首页显式命名并开启 keepalive，其他页面不受影响', () => {
    const mangaSource = readFileSync(resolve(APP_DIR, 'pages/manga/index.vue'), 'utf8');
    const novelSource = readFileSync(resolve(APP_DIR, 'pages/novel/index.vue'), 'utf8');
    const shelfSource = readFileSync(resolve(APP_DIR, 'pages/shelf.vue'), 'utf8');
    const classifySource = readFileSync(resolve(APP_DIR, 'pages/classify/index.vue'), 'utf8');

    expect(mangaSource).toContain("name: 'MangaListPage'");
    expect(mangaSource).toContain('keepalive: true');
    expect(novelSource).toContain("name: 'NovelListPage'");
    expect(novelSource).toContain('keepalive: true');
    expect(shelfSource).not.toContain('keepalive: true');
    expect(classifySource).not.toContain('keepalive: true');
  });

  it('usePublicTags 在常规加载复用缓存，手动刷新时绕过缓存重新请求', () => {
    void usePublicTags();
    const call = mocks.useAsyncData.mock.calls[0];
    expect(call?.[0]).toBe('public-tags');
    const getCachedData = call?.[2]?.getCachedData;
    expect(getCachedData).toBeTypeOf('function');

    const cachedTags: Array<PublicTagItem> = [
      { id: 1, kind: 'Genre', name: '校园', coverUrl: null, workTotal: 12 },
    ];
    const nuxtApp = {
      payload: { data: { 'public-tags': cachedTags } },
      static: { data: {} },
    };

    expect(getCachedData?.('public-tags', nuxtApp, { cause: 'initial' })).toBe(cachedTags);
    expect(getCachedData?.('public-tags', nuxtApp, { cause: 'watch' })).toBe(cachedTags);
    expect(getCachedData?.('public-tags', nuxtApp, { cause: 'refresh:manual' })).toBeUndefined();

    const staticOnlyApp = {
      payload: { data: {} },
      static: { data: { 'public-tags': cachedTags } },
    };
    expect(getCachedData?.('public-tags', staticOnlyApp, { cause: 'initial' })).toBe(cachedTags);
  });

  it('BookshelfHome 与 MobileCategoryShortcuts 在 KeepAlive 失活时执行清理与防动画重播', () => {
    const homeScript =
      parse(readFileSync(resolve(APP_DIR, 'components/common/BookshelfHome.vue'), 'utf8'))
        .descriptor.scriptSetup?.content ?? '';
    expect(homeScript).toContain('onActivated');
    expect(homeScript).toContain('onDeactivated');
    expect(homeScript).toContain('abortLoadMore()');
    expect(homeScript).toContain('getCachedData');

    const shortcutsScript =
      parse(readFileSync(resolve(APP_DIR, 'components/common/MobileCategoryShortcuts.vue'), 'utf8'))
        .descriptor.scriptSetup?.content ?? '';
    expect(shortcutsScript).toContain('onDeactivated');
    expect(shortcutsScript).toContain('animateOutline.value = false');
    expect(shortcutsScript).toContain('requestAnimationFrame');
  });
});

// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
import type { Component, Ref } from 'vue';
import { createVuetify } from 'vuetify';

import type { PublicTagItem } from '@moelian/contracts/public';
import MobileCategoryShortcuts from '~/components/common/MobileCategoryShortcuts.vue';
import { PUBLIC_TAGS_CACHE_TTL_MS, usePublicTags } from '~/composables/usePublicTags';
import { SITE_THEMES } from '~/utils/siteTheme';

interface CapturedAsyncDataCall {
  key: string;
  handler: (nuxtApp?: object) => Promise<Array<PublicTagItem>>;
  getCachedData?: (
    key: string,
    nuxtApp: { payload: { data: Record<string, unknown> } },
    context: { cause: 'initial' | 'refresh:hook' | 'refresh:manual' | 'watch' },
  ) => Array<PublicTagItem> | undefined;
}

const mocks = vi.hoisted(() => ({
  capturedCalls: [] as Array<CapturedAsyncDataCall>,
  listAll: vi.fn<() => Promise<Array<PublicTagItem>>>(),
  useState: vi.fn<(key: string, init: () => unknown) => Ref<unknown>>(),
  publicTagsResult: {
    data: null as Ref<Array<PublicTagItem> | null> | null,
    status: null as Ref<'idle' | 'pending' | 'success' | 'error'> | null,
    error: null as Ref<unknown> | null,
    refresh: vi.fn<() => Promise<void>>(),
  },
}));

vi.mock('#app/composables/asyncData', () => ({
  useAsyncData: (
    key: string,
    handler: CapturedAsyncDataCall['handler'],
    options?: { getCachedData?: CapturedAsyncDataCall['getCachedData'] },
  ) => {
    mocks.capturedCalls.push({ key, handler, getCachedData: options?.getCachedData });
    return {
      data: mocks.publicTagsResult.data ?? ref<Array<PublicTagItem> | null>(null),
      status: mocks.publicTagsResult.status ?? ref('success'),
      error: mocks.publicTagsResult.error ?? ref(null),
      refresh: mocks.publicTagsResult.refresh,
    };
  },
}));

vi.mock('#app/composables/state', () => ({ useState: mocks.useState }));

vi.mock('~/composables/usePublicApi', () => ({
  usePublicApi: () => ({ tags: { listAll: mocks.listAll } }),
}));

vi.mock('~/composables/useSiteTheme', () => ({
  useSiteTheme: () => ({
    hasSeasonalTheme: false,
    isSeasonalActive: ref(false),
    themeKey: ref('default'),
    themeConfig: ref(SITE_THEMES.default),
    toggleSeasonalTheme: () => {},
  }),
}));

const sampleTags: Array<PublicTagItem> = [
  { id: 1, kind: 'Genre', name: '校园', coverUrl: null, thumbnailUrl: null, workTotal: 12 },
  { id: 2, kind: 'Genre', name: '日常', coverUrl: null, thumbnailUrl: null, workTotal: 8 },
  { id: 3, kind: 'Genre', name: '奇幻', coverUrl: null, thumbnailUrl: null, workTotal: 5 },
];

const PAGES_DIR = resolve(import.meta.dirname, '../../../app/pages');

let stateStore: Map<string, Ref<unknown>>;
let cleanupApp: (() => void) | undefined;

beforeEach(() => {
  localStorage.clear();
  mocks.capturedCalls.length = 0;
  mocks.listAll.mockReset().mockResolvedValue(sampleTags);
  mocks.publicTagsResult.data = ref<Array<PublicTagItem> | null>(sampleTags);
  mocks.publicTagsResult.status = ref('success');
  mocks.publicTagsResult.error = ref(null);
  mocks.publicTagsResult.refresh.mockReset().mockResolvedValue(undefined);

  stateStore = new Map();
  mocks.useState.mockReset().mockImplementation((key: string, init: () => unknown) => {
    let state = stateStore.get(key);
    if (!state) {
      state = ref(init());
      stateStore.set(key, state);
    }
    return state;
  });

  vi.stubGlobal('visualViewport', {
    width: 390,
    height: 844,
    offsetLeft: 0,
    offsetTop: 0,
    scale: 1,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  });
});

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('书架主页 KeepAlive 范围契约', () => {
  it('仅漫画与小说书架启用 keepalive 并声明组件名，分类与个人书架保持非保活', () => {
    const manga = readFileSync(resolve(PAGES_DIR, 'manga/index.vue'), 'utf8');
    const novel = readFileSync(resolve(PAGES_DIR, 'novel/index.vue'), 'utf8');
    const classify = readFileSync(resolve(PAGES_DIR, 'classify/index.vue'), 'utf8');
    const shelf = readFileSync(resolve(PAGES_DIR, 'shelf.vue'), 'utf8');

    expect(manga).toContain("name: 'MangaListPage'");
    expect(manga).toContain('keepalive: true');
    expect(novel).toContain("name: 'NovelListPage'");
    expect(novel).toContain('keepalive: true');
    expect(classify).not.toContain('keepalive: true');
    expect(shelf).not.toContain('keepalive: true');
  });
});

describe('usePublicTags TTL 缓存与显式刷新穿透', () => {
  it('TTL 内命中缓存、超期失效，且 refresh:manual 与 refresh:hook 始终穿透缓存', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T12:00:00Z'));

    void usePublicTags();
    const call = mocks.capturedCalls[0];
    if (!call?.getCachedData) throw new Error('缺少 usePublicTags getCachedData 配置');

    const nuxtApp = { payload: { data: {} as Record<string, unknown> } };
    expect(call.getCachedData('public-tags', nuxtApp, { cause: 'initial' })).toBeUndefined();

    const fetched = await call.handler(nuxtApp);
    nuxtApp.payload.data['public-tags'] = fetched;

    expect(call.getCachedData('public-tags', nuxtApp, { cause: 'initial' })).toEqual(sampleTags);
    expect(call.getCachedData('public-tags', nuxtApp, { cause: 'refresh:manual' })).toBeUndefined();
    expect(call.getCachedData('public-tags', nuxtApp, { cause: 'refresh:hook' })).toBeUndefined();

    vi.advanceTimersByTime(PUBLIC_TAGS_CACHE_TTL_MS - 1);
    expect(call.getCachedData('public-tags', nuxtApp, { cause: 'initial' })).toEqual(sampleTags);

    vi.advanceTimersByTime(2);
    expect(call.getCachedData('public-tags', nuxtApp, { cause: 'initial' })).toBeUndefined();
  });

  it('SSR payload 水合数据在首跳命中缓存并从水合时刻起算 TTL', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T12:00:00Z'));

    void usePublicTags();
    const call = mocks.capturedCalls[0];
    if (!call?.getCachedData) throw new Error('缺少 usePublicTags getCachedData 配置');

    const hydratedNuxtApp = { payload: { data: { 'public-tags': sampleTags } } };
    expect(call.getCachedData('public-tags', hydratedNuxtApp, { cause: 'initial' })).toEqual(
      sampleTags,
    );

    vi.advanceTimersByTime(PUBLIC_TAGS_CACHE_TTL_MS + 1);
    expect(
      call.getCachedData('public-tags', hydratedNuxtApp, { cause: 'initial' }),
    ).toBeUndefined();
  });
});

describe('MobileCategoryShortcuts KeepAlive 激活/失活与描边动效行为', () => {
  it('重复点击已选分类不播放描边，失活关闭弹窗与取消 rAF，重激活重新居中已选分类', async () => {
    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const cancelRaf = vi.fn<(id: number) => void>((id) => {
      rafCallbacks.delete(id);
    });
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn<(cb: FrameRequestCallback) => number>((cb) => {
        const id = nextRafId++;
        rafCallbacks.set(id, cb);
        return id;
      }),
    );
    vi.stubGlobal('cancelAnimationFrame', cancelRaf);

    const flushRaf = () => {
      const callbacks = [...rafCallbacks.values()];
      rafCallbacks.clear();
      for (const cb of callbacks) cb(performance.now());
    };

    const activeView = ref<'shortcuts' | 'other'>('shortcuts');
    const selectedTags = ref<Array<string>>([]);
    const emitted: Array<string | undefined> = [];

    const ShortcutsHost = defineComponent({
      name: 'ShortcutsHost',
      setup() {
        return () =>
          h(MobileCategoryShortcuts as Component, {
            selectedTags: selectedTags.value,
            onSelect: (tag: string | undefined) => {
              emitted.push(tag);
              selectedTags.value = tag ? [tag] : [];
            },
          });
      },
    });
    const OtherHost = defineComponent({
      name: 'OtherHost',
      setup: () => () => h('div', { class: 'other-tab' }),
    });

    const app = createApp(
      defineComponent({
        setup() {
          return () =>
            h(KeepAlive, null, () =>
              h(activeView.value === 'shortcuts' ? ShortcutsHost : OtherHost),
            );
        },
      }),
    );
    app.use(createVuetify());

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();
    await nextTick();
    flushRaf();

    const list = host.querySelector<HTMLDivElement>('.shortcut-list');
    if (!list) throw new Error('缺少快捷分类列表');
    const scrollTo = vi.fn<(options: ScrollToOptions) => void>();
    Object.defineProperty(list, 'scrollTo', { configurable: true, value: scrollTo });
    Object.defineProperty(list, 'scrollWidth', { configurable: true, get: () => 500 });
    Object.defineProperty(list, 'clientWidth', { configurable: true, get: () => 300 });
    Object.defineProperty(list, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, width: 300, right: 300, top: 0, bottom: 80, height: 80 }),
    });

    const buttons = host.querySelectorAll<HTMLButtonElement>('.shortcut-list > button.shortcut');
    const recommendationBtn = buttons[0];
    const campusBtn = buttons[1];
    if (!recommendationBtn || !campusBtn) throw new Error('缺少分类按钮');

    Object.defineProperty(campusBtn, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 260, width: 70, right: 330, top: 0, bottom: 80, height: 80 }),
    });

    // 首屏与重复点击已选「最近更新」均不播描边动画。
    expect(host.querySelector('.shortcut-outline--animate')).toBeNull();
    recommendationBtn.click();
    await nextTick();
    expect(host.querySelector('.shortcut-outline--animate')).toBeNull();
    expect(emitted).toEqual([undefined]);

    // 切选「校园」时开启描边动效。
    campusBtn.click();
    await nextTick();
    expect(host.querySelector('.shortcut-outline--animate')).not.toBeNull();
    flushRaf();

    // 打开全部分类弹窗，再通过 KeepAlive 切走失活：自动收起弹窗并重置描边动效。
    const addBtn = host.querySelector<HTMLButtonElement>('button.shortcut-add');
    if (!addBtn) throw new Error('缺少添加分类按钮');
    addBtn.click();
    await nextTick();
    await nextTick();
    expect(document.body.querySelector('.category-manager')).not.toBeNull();

    activeView.value = 'other';
    await nextTick();
    await nextTick();
    expect(document.body.querySelector('.v-overlay--active .category-manager')).toBeNull();

    // 切回激活：DOM 重新挂载后 scrollLeft 被浏览器清零，应经 rAF 重新居中已选「校园」项。
    list.scrollLeft = 0;
    scrollTo.mockClear();
    activeView.value = 'shortcuts';
    await nextTick();
    expect(host.querySelector('.shortcut-outline--animate')).toBeNull();
    expect(scrollTo).not.toHaveBeenCalled();
    flushRaf();
    expect(scrollTo).toHaveBeenCalledWith({ left: 145 });
  });
});

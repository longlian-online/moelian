// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computed,
  createApp,
  defineComponent,
  h,
  KeepAlive,
  nextTick,
  reactive,
  ref,
  Suspense,
  watch,
} from 'vue';
import type { Component, Ref } from 'vue';
import type { LocationQuery, LocationQueryRaw } from 'vue-router';
import { createVuetify } from 'vuetify';

import { ContentType, LengthType, SerialStatus } from '@moelian/contracts/common';
import type { PublicWorkListOutput, PublicWorkSummary } from '@moelian/contracts/public';
import BookshelfHome from '~/components/common/BookshelfHome.vue';

const mocks = vi.hoisted(() => ({
  route: null as { path: string; query: LocationQuery } | null,
  navigateTo:
    vi.fn<
      (
        target: { path: string; query?: LocationQueryRaw },
        options?: { replace?: boolean },
      ) => Promise<void>
    >(),
  listWorks: vi.fn<(input: { query: Record<string, unknown> }) => Promise<PublicWorkListOutput>>(),
  showError: vi.fn<(error: unknown) => void>(),
  stateStore: new Map<string, Ref<unknown>>(),
}));

vi.mock('#app/composables/router', () => ({
  useRoute: () => mocks.route,
  navigateTo: mocks.navigateTo,
}));

vi.mock('#app/composables/error', () => ({
  showError: mocks.showError,
  createError: (payload: Record<string, unknown>) => payload,
}));

vi.mock('#app/composables/state', () => ({
  useState: (key: string, init: () => unknown) => {
    let state = mocks.stateStore.get(key);
    if (!state) {
      state = ref(init());
      mocks.stateStore.set(key, state);
    }
    return state;
  },
}));

vi.mock('#app/composables/asyncData', () => ({
  useAsyncData: (
    keySource: Ref<string> | (() => string),
    handler: (nuxtApp: unknown, ctx: { signal: AbortSignal }) => Promise<PublicWorkListOutput>,
  ) => {
    const data = ref<PublicWorkListOutput | null>(null);
    const pending = ref(false);
    const status = ref<'idle' | 'pending' | 'success' | 'error'>('idle');
    const error = ref<unknown>(null);
    const key = computed(() => (typeof keySource === 'function' ? keySource() : keySource.value));
    let seq = 0;

    const execute = async () => {
      const currentSeq = ++seq;
      pending.value = true;
      status.value = 'pending';
      error.value = null;
      try {
        const res = await handler({}, { signal: new AbortController().signal });
        if (currentSeq !== seq) return;
        data.value = res;
        status.value = 'success';
      } catch (err) {
        if (currentSeq !== seq) return;
        error.value = err;
        status.value = 'error';
      } finally {
        if (currentSeq === seq) {
          pending.value = false;
        }
      }
    };

    watch(
      key,
      () => {
        void execute();
      },
      { immediate: true },
    );

    return { data, pending, status, error };
  },
}));

vi.mock('#app/nuxt', () => ({
  tryUseNuxtApp: () => ({ isHydrating: false, payload: { serverRendered: false } }),
}));

vi.mock('~/composables/usePublicApi', () => ({
  usePublicApi: () => ({ works: { list: mocks.listWorks } }),
}));

vi.mock('~/composables/useDevice', () => ({
  useDevice: () => ({ isMobile: ref(false) }),
}));

vi.mock('~/composables/useSiteOrigin', () => ({
  useSiteOrigin: () => ref('https://moelian.test'),
}));

vi.mock('~/composables/usePageSeo', () => ({
  usePageSeo: () => ({ title: ref('moelian - 百合漫画') }),
}));

vi.mock('#app/composables/head', () => ({
  useHead: () => {},
}));

vi.mock('~/components/common/BookshelfDisplay.vue', () => ({
  default: defineComponent({
    name: 'BookshelfDisplay',
    props: {
      works: { type: Array, required: true },
      loading: { type: Boolean, default: false },
    },
    setup(props) {
      return () =>
        h('div', {
          class: 'stub-bookshelf-display',
          'data-loading': String(props.loading),
          'data-count': String(props.works.length),
        });
    },
  }),
}));

vi.mock('~/components/common/EmptyState.vue', () => ({
  default: defineComponent({
    name: 'EmptyState',
    props: { title: { type: String, default: '' } },
    setup(props) {
      return () => h('div', { class: 'stub-empty-state' }, props.title);
    },
  }),
}));

vi.mock('~/components/common/WorkLibraryFilterBar.vue', () => ({
  default: defineComponent({
    name: 'WorkLibraryFilterBar',
    setup: () => () => h('div', { class: 'stub-filter-bar' }),
  }),
}));

const makeWork = (id: number, title: string): PublicWorkSummary => ({
  id,
  title,
  contentType: ContentType.Manga,
  author: '测试作者',
  group: null,
  description: '',
  lengthType: LengthType.Short,
  serialStatus: SerialStatus.Serializing,
  coverUrl: null,
  publishedAt: '2026-12-01T00:00:00.000Z',
  lastChapterPublishedAt: '2026-12-10T00:00:00.000Z',
  publishedChapterCount: 3,
  lastChapterSortOrder: 3,
  tags: [],
});

const deferred = <T>() => Promise.withResolvers<T>();

let cleanupApp: (() => void) | undefined;

beforeEach(() => {
  mocks.route = reactive({ path: '/manga', query: {} });
  mocks.stateStore.clear();
  mocks.listWorks.mockReset();
  mocks.showError.mockReset();
  mocks.navigateTo.mockReset().mockImplementation(async (target) => {
    if (!mocks.route) return;
    mocks.route.path = target.path;
    const nextQuery: LocationQuery = {};
    for (const [k, v] of Object.entries(target.query ?? {})) {
      if (v === undefined) continue;
      nextQuery[k] = Array.isArray(v)
        ? v.map((item) => (item === null ? null : String(item)))
        : v === null
          ? null
          : String(v);
    }
    mocks.route.query = nextQuery;
  });
});

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const flushAsync = async () => {
  await Promise.resolve();
  await nextTick();
  await Promise.resolve();
  await nextTick();
};

describe('BookshelfHome KeepAlive 隔离与越界分页纠偏', () => {
  it('KeepAlive 失活切往其它路由并变更 query 时，不触发后台漫画请求且切回保留快照', async () => {
    mocks.listWorks.mockResolvedValue({
      items: [makeWork(1, '漫画甲'), makeWork(2, '漫画乙')],
      total: 2,
    });

    const activeView = ref<'manga' | 'other'>('manga');
    const MangaHost = defineComponent({
      name: 'MangaHost',
      setup: () => () => h(BookshelfHome as Component, { contentType: 'manga' }),
    });
    const OtherHost = defineComponent({
      name: 'OtherHost',
      setup: () => () => h('div', { class: 'other-view' }),
    });

    const app = createApp(
      defineComponent({
        setup: () => () =>
          h(Suspense, null, {
            default: () =>
              h(KeepAlive, null, () => h(activeView.value === 'manga' ? MangaHost : OtherHost)),
          }),
      }),
    );
    app.use(createVuetify());

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();

    await flushAsync();
    expect(mocks.listWorks).toHaveBeenCalledTimes(1);
    expect(host.querySelector('.stub-bookshelf-display')?.getAttribute('data-count')).toBe('2');

    // 切往 /novel 并反复变更筛选与页码：失活的漫画书架绝不发后台请求
    if (mocks.route) {
      mocks.route.path = '/novel';
      mocks.route.query = { sort: 'PUBLISH', length: 'Long', page: '2' };
    }
    activeView.value = 'other';
    await flushAsync();

    if (mocks.route) {
      mocks.route.query = { sort: 'PUBLISH', length: 'Short', page: '3' };
    }
    await flushAsync();
    expect(mocks.listWorks).toHaveBeenCalledTimes(1);

    // 切回 /manga：原规范页快照仍在，无错条件闪现
    if (mocks.route) {
      mocks.route.path = '/manga';
      mocks.route.query = {};
    }
    activeView.value = 'manga';
    await flushAsync();
    expect(mocks.listWorks).toHaveBeenCalledTimes(1);
    expect(host.querySelector('.stub-bookshelf-display')?.getAttribute('data-count')).toBe('2');
  });

  it('越界页码自动 replace 纠偏期间保持有效快照，不闪烁空书架', async () => {
    const page2Request = deferred<PublicWorkListOutput>();
    mocks.listWorks
      .mockResolvedValueOnce({
        items: [makeWork(1, '第一页作品')],
        total: 30,
      })
      .mockResolvedValueOnce({
        items: [],
        total: 30,
      })
      .mockReturnValueOnce(page2Request.promise);

    const app = createApp(
      defineComponent({
        setup: () => () =>
          h(Suspense, null, {
            default: () => h(BookshelfHome as Component, { contentType: 'manga' }),
          }),
      }),
    );
    app.use(createVuetify());

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();

    await flushAsync();
    expect(host.querySelector('.stub-bookshelf-display')?.getAttribute('data-count')).toBe('1');

    // 跳转越界第 99 页：返回 items=[]、total=30 -> 立即 replace 到第 2 页，过渡期间保留第 1 页快照
    if (mocks.route) {
      mocks.route.query = { page: '99' };
    }
    await flushAsync();

    expect(mocks.navigateTo).toHaveBeenCalledTimes(1);
    const [target, options] = mocks.navigateTo.mock.calls[0] ?? [];
    expect(target?.path).toBe('/manga');
    expect(target?.query?.page).toBe('2');
    expect(options).toEqual({ replace: true });
    expect(host.querySelector('.stub-bookshelf-display')?.getAttribute('data-count')).toBe('1');
    expect(host.querySelector('.stub-empty-state')).toBeNull();

    // 第 2 页返回后平滑切换为真实第 2 页数据
    page2Request.resolve({
      items: [makeWork(25, '第二页甲'), makeWork(26, '第二页乙')],
      total: 30,
    });
    await flushAsync();
    expect(host.querySelector('.stub-bookshelf-display')?.getAttribute('data-count')).toBe('2');
  });
});

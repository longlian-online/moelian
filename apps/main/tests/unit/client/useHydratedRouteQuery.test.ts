// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, reactive } from 'vue';
import type { LocationQuery } from 'vue-router';

import { useHydratedRouteQuery } from '~/composables/useHydratedRouteQuery';

const nuxt = vi.hoisted(() => ({
  route: null as { query: LocationQuery } | null,
  tryUseNuxtApp:
    vi.fn<() => { isHydrating: boolean; payload: { serverRendered?: boolean } } | null>(),
}));

vi.mock('#app/composables/router', () => ({
  useRoute: () => nuxt.route,
}));
vi.mock('#app/nuxt', () => ({
  tryUseNuxtApp: nuxt.tryUseNuxtApp,
}));

let cleanupApp: (() => void) | undefined;

beforeEach(() => {
  nuxt.route = reactive<{ query: LocationQuery }>({
    query: { tags: '校园', key: '终将' },
  });
  nuxt.tryUseNuxtApp.mockReset();
});

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('useHydratedRouteQuery', () => {
  it('SSR 首轮水合期间返回空对象，挂载完成后平滑切为实时 route.query', async () => {
    nuxt.tryUseNuxtApp.mockReturnValue({
      isHydrating: true,
      payload: { serverRendered: true },
    });

    const snapshots: Array<LocationQuery> = [];
    const app = createApp(
      defineComponent({
        setup() {
          const query = useHydratedRouteQuery();
          snapshots.push({ ...query.value });
          return () => h('div', JSON.stringify(query.value));
        },
      }),
    );

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();

    expect(snapshots[0]).toEqual({});

    await nextTick();
    expect(host.textContent).toBe(JSON.stringify({ tags: '校园', key: '终将' }));

    if (nuxt.route) {
      nuxt.route.query = { tags: '日常' };
    }
    await nextTick();
    expect(host.textContent).toBe(JSON.stringify({ tags: '日常' }));
  });

  it('站内 SPA 跳转或纯 CSR 场景零延迟直接返回实时 route.query', () => {
    nuxt.tryUseNuxtApp.mockReturnValue({
      isHydrating: false,
      payload: { serverRendered: true },
    });

    let initialQuery: LocationQuery | undefined;
    const app = createApp(
      defineComponent({
        setup() {
          const query = useHydratedRouteQuery();
          initialQuery = { ...query.value };
          return () => h('div', JSON.stringify(query.value));
        },
      }),
    );

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();

    expect(initialQuery).toEqual({ tags: '校园', key: '终将' });
  });
});

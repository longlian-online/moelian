// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';

import Book3D from '~/components/common/Book3D.vue';

vi.mock('#app/components/nuxt-link', async () => {
  const vue = await import('vue');
  return {
    default: vue.defineComponent({
      name: 'NuxtLink',
      props: { to: { type: String, default: undefined } },
      setup(props, { slots }) {
        return () => vue.h('a', { href: props.to }, slots.default?.());
      },
    }),
    createNuxtLinkVNode: vue.createVNode,
    createNuxtLinkBlock: vue.createBlock,
  };
});

vi.mock('~/composables/useGlobalTooltip', () => ({
  useGlobalTooltip: () => ({
    tooltipListeners: () => ({}),
  }),
}));

let cleanupApp: (() => void) | undefined;
let reducedMotion = false;
let nowMs = 1000;
let initialImageComplete = false;
let initialImageWidth = 0;
let initialImageHeight = 0;

const mountBook = (props: {
  coverUrl: string | null;
  loading?: boolean;
  eager?: boolean;
  homepage?: boolean;
  title?: string;
  author?: string;
}) => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(
    defineComponent({
      setup() {
        return () =>
          h(Book3D, {
            homepage: true,
            title: '测试作品',
            author: '作者',
            ...props,
          });
      },
    }),
  );
  app.use(pinia);
  app.mount(host);
  cleanupApp = () => {
    app.unmount();
    host.remove();
  };
  return host;
};

beforeEach(() => {
  reducedMotion = false;
  nowMs = 1000;
  initialImageComplete = false;
  initialImageWidth = 0;
  initialImageHeight = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockImplementation(
    () => initialImageComplete,
  );
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockImplementation(
    () => initialImageWidth,
  );
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockImplementation(
    () => initialImageHeight,
  );
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? reducedMotion : false,
      media: query,
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    })),
  );
});

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Book3D 封面加载与骨架卸载行为', () => {
  it('普通延迟加载封面保持静态占位不启扫光，eager 或 loading 状态启用扫光', () => {
    const lazyHost = mountBook({ coverUrl: 'https://cdn.example.com/a.webp' });
    expect(lazyHost.querySelector('.book-cover-main--loading')).toBeNull();
    expect(lazyHost.querySelector('.book-image-loading')?.getAttribute('role')).toBe('status');
    cleanupApp?.();

    const eagerHost = mountBook({ coverUrl: 'https://cdn.example.com/a.webp', eager: true });
    expect(eagerHost.querySelector('.book-cover-main--loading')).not.toBeNull();
    cleanupApp?.();

    const loadingHost = mountBook({ coverUrl: null, loading: true });
    expect(loadingHost.querySelector('.book-cover-main--loading')).not.toBeNull();
  });

  it('慢速加载在常规动效下淡出并在 opacity transitionend 后卸载骨架', async () => {
    const host = mountBook({ coverUrl: 'https://cdn.example.com/slow.webp' });
    const img = host.querySelector<HTMLImageElement>('img.book-cover-image');
    expect(img).not.toBeNull();

    const beforeSkeleton = host.querySelector<HTMLElement>('.book-image-loading');
    expect(beforeSkeleton).not.toBeNull();
    nowMs = 1200;
    img?.dispatchEvent(new Event('load'));
    await nextTick();

    const skeleton = host.querySelector<HTMLElement>('.book-image-loading');
    expect(skeleton).not.toBeNull();
    expect(skeleton?.classList.contains('book-image-loading--hidden')).toBe(true);
    expect(skeleton?.getAttribute('role')).toBeNull();
    expect(skeleton?.getAttribute('aria-hidden')).toBe('true');

    const transitionEvent = new Event('transitionend');
    Object.defineProperty(transitionEvent, 'propertyName', { value: 'opacity' });
    skeleton?.dispatchEvent(transitionEvent);
    await nextTick();

    expect(host.querySelector('.book-image-loading')).toBeNull();
  });

  it('prefers-reduced-motion 开启时慢速加载直接卸载骨架，不依赖 transitionend', async () => {
    reducedMotion = true;
    const host = mountBook({ coverUrl: 'https://cdn.example.com/reduced.webp' });
    const img = host.querySelector<HTMLImageElement>('img.book-cover-image');

    nowMs = 1300;
    img?.dispatchEvent(new Event('load'));
    await nextTick();

    expect(host.querySelector('.book-image-loading')).toBeNull();
  });

  it('节点脱离文档（如 KeepAlive 失活）期间加载完成时直接卸载骨架，防止残留', async () => {
    const host = mountBook({ coverUrl: 'https://cdn.example.com/detached.webp' });
    const img = host.querySelector<HTMLImageElement>('img.book-cover-image');
    host.remove();

    nowMs = 1300;
    img?.dispatchEvent(new Event('load'));
    await nextTick();

    expect(host.querySelector('.book-image-loading')).toBeNull();
  });

  it('挂载时已命中浏览器缓存（img.complete）直接卸载骨架', async () => {
    initialImageComplete = true;
    initialImageWidth = 278;
    initialImageHeight = 400;
    const host = mountBook({ coverUrl: 'https://cdn.example.com/cached.webp' });
    await nextTick();

    expect(host.querySelector('.book-image-loading')).toBeNull();
    expect(host.querySelector('.book-cover-error')).toBeNull();
  });

  it('极速命中缓存（< 48ms）或加载失败时立刻卸载骨架并展示错误兜底图', async () => {
    const fastHost = mountBook({ coverUrl: 'https://cdn.example.com/fast.webp' });
    const fastImg = fastHost.querySelector<HTMLImageElement>('img.book-cover-image');
    nowMs = 1010;
    fastImg?.dispatchEvent(new Event('load'));
    await nextTick();
    expect(fastHost.querySelector('.book-image-loading')).toBeNull();
    cleanupApp?.();

    const errorHost = mountBook({ coverUrl: 'https://cdn.example.com/broken.webp' });
    const errorImg = errorHost.querySelector<HTMLImageElement>('img.book-cover-image');
    errorImg?.dispatchEvent(new Event('error'));
    await nextTick();
    expect(errorHost.querySelector('.book-image-loading')).toBeNull();
    expect(errorHost.querySelector('.book-cover-error')).not.toBeNull();
  });
});

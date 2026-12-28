// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref } from 'vue';

import Book3D from '~/components/common/Book3D.vue';

vi.mock('#app/components/nuxt-link', async () => {
  const vue = await import('vue');
  return {
    default: vue.defineComponent({
      name: 'NuxtLink',
      props: { to: { type: String, default: undefined } },
      setup(props, { slots, attrs }) {
        return () => vue.h('a', { ...attrs, href: props.to }, slots.default?.());
      },
    }),
    createNuxtLinkVNode: vue.createVNode,
    createNuxtLinkBlock: vue.createBlock,
  };
});

// happy-dom 默认将 HTMLImageElement.complete 恒定返回 true，测试中改为可控状态贴近真实浏览器。
const originalCompleteDescriptor = Object.getOwnPropertyDescriptor(
  HTMLImageElement.prototype,
  'complete',
);
const originalNaturalWidthDescriptor = Object.getOwnPropertyDescriptor(
  HTMLImageElement.prototype,
  'naturalWidth',
);
const originalNaturalHeightDescriptor = Object.getOwnPropertyDescriptor(
  HTMLImageElement.prototype,
  'naturalHeight',
);

let defaultImageComplete = false;
let defaultNaturalWidth = 0;
let defaultNaturalHeight = 0;

let unmountCurrent: (() => void) | undefined;

const mountBook = (initialProps: Record<string, unknown>) => {
  const host = document.createElement('div');
  document.body.append(host);
  const propsRef = ref(initialProps);
  const emittedWidths: Array<number> = [];

  const app = createApp(
    defineComponent({
      setup() {
        return () =>
          h(Book3D, {
            title: '终将成为你',
            author: '仲谷鳰',
            coverUrl: 'https://storage.moelian.longlian.online/Cover/a.webp!cover_md',
            ...propsRef.value,
            onImageLoad: (width: number) => emittedWidths.push(width),
          });
      },
    }),
  );

  app.mount(host);
  unmountCurrent = () => app.unmount();

  return { host, propsRef, emittedWidths };
};

beforeEach(() => {
  defaultImageComplete = false;
  defaultNaturalWidth = 0;
  defaultNaturalHeight = 0;
  Object.defineProperty(HTMLImageElement.prototype, 'complete', {
    configurable: true,
    get: () => defaultImageComplete,
  });
  Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', {
    configurable: true,
    get: () => defaultNaturalWidth,
  });
  Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', {
    configurable: true,
    get: () => defaultNaturalHeight,
  });
});

afterEach(() => {
  unmountCurrent?.();
  unmountCurrent = undefined;
  document.body.innerHTML = '';
  if (originalCompleteDescriptor) {
    Object.defineProperty(HTMLImageElement.prototype, 'complete', originalCompleteDescriptor);
  }
  if (originalNaturalWidthDescriptor) {
    Object.defineProperty(
      HTMLImageElement.prototype,
      'naturalWidth',
      originalNaturalWidthDescriptor,
    );
  }
  if (originalNaturalHeightDescriptor) {
    Object.defineProperty(
      HTMLImageElement.prototype,
      'naturalHeight',
      originalNaturalHeightDescriptor,
    );
  }
});

describe('Book3D 原生 <img> 封面渲染与续签稳定性', () => {
  it('详情页 eager + fetchPriority=high 输出可见原生 <img>（loading=eager, fetchpriority=high, 无 display:none 与骨架 logo）', async () => {
    const { host } = mountBook({ homepage: true, eager: true, fetchPriority: 'high' });
    await nextTick();
    const imgs = host.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    const img = imgs[0];
    expect(img?.getAttribute('src')).toBe(
      'https://storage.moelian.longlian.online/Cover/a.webp!cover_md',
    );
    expect(img?.getAttribute('alt')).toBe('终将成为你 封面');
    expect(img?.getAttribute('width')).toBe('266');
    expect(img?.getAttribute('height')).toBe('369');
    expect(img?.getAttribute('loading')).toBe('eager');
    expect(img?.getAttribute('fetchpriority')).toBe('high');
    expect(img?.getAttribute('decoding')).toBe('async');
    expect(img?.style.display).not.toBe('none');
    expect(host.querySelector('.book-image-loading')).toBeNull();
    expect(host.querySelector('.book-cover-main--error')).toBeNull();
  });

  it('首屏次高优档（仅传 eager）仅取消懒加载且不附加 fetchpriority', async () => {
    const { host } = mountBook({ homepage: true, eager: true });
    await nextTick();
    const img = host.querySelector('img');
    expect(img?.getAttribute('loading')).toBe('eager');
    expect(img?.getAttribute('fetchpriority')).toBeNull();
  });

  it('列表页默认懒加载且非 loading 时 aria-busy 为 false，loading 占位态采用纯 CSS 骨架且零 <img>', () => {
    const { host } = mountBook({ homepage: true });
    const img = host.querySelector('img');
    expect(img?.getAttribute('loading')).toBe('lazy');
    expect(img?.getAttribute('fetchpriority')).toBeNull();
    expect(host.querySelector('.book-cover-main')?.getAttribute('aria-busy')).toBe('false');

    unmountCurrent?.();
    document.body.innerHTML = '';
    const skeleton = mountBook({ homepage: true, loading: true, coverUrl: null });
    expect(skeleton.host.querySelectorAll('img')).toHaveLength(0);
    expect(skeleton.host.querySelector('.book-image-loading')).not.toBeNull();
    expect(skeleton.host.querySelector('.book-cover-main')?.getAttribute('aria-busy')).toBe('true');
  });

  it('已加载封面续签不闪烁，裂图平滑回退且刷新新签名或换图路径时立即恢复重试', async () => {
    const { host, propsRef } = mountBook({
      homepage: true,
      coverUrl: 'https://storage.moelian.longlian.online/Cover/a.webp?token=aaa&t=1',
    });

    const img = host.querySelector('img');
    expect(img).not.toBeNull();

    // 正常状态仅轮换 token/t 时保持稳定，不进入错误态。
    propsRef.value = {
      homepage: true,
      coverUrl: 'https://storage.moelian.longlian.online/Cover/a.webp?token=bbb&t=2',
    };
    await nextTick();
    expect(host.querySelector('.book-cover-main--error')).toBeNull();
    expect(img?.getAttribute('src')).toBe(
      'https://storage.moelian.longlian.online/Cover/a.webp?token=bbb&t=2',
    );

    // 触发裂图后平滑回退 error-default.webp。
    img?.dispatchEvent(new Event('error'));
    await nextTick();
    expect(img?.getAttribute('src')).toContain('error-default.webp');
    expect(host.querySelector('.book-cover-main--error')).not.toBeNull();

    // 裂图后若父级刷新出新签名 URL，立即解除错误态重试加载。
    propsRef.value = {
      homepage: true,
      coverUrl: 'https://storage.moelian.longlian.online/Cover/a.webp?token=ccc&t=3',
    };
    await nextTick();
    expect(img?.getAttribute('src')).toBe(
      'https://storage.moelian.longlian.online/Cover/a.webp?token=ccc&t=3',
    );
    expect(host.querySelector('.book-cover-main--error')).toBeNull();

    // 真正切换封面资源路径时同样重置错误态并加载新封面。
    img?.dispatchEvent(new Event('error'));
    await nextTick();
    propsRef.value = {
      homepage: true,
      coverUrl: 'https://storage.moelian.longlian.online/Cover/b.webp!cover_md',
    };
    await nextTick();
    expect(img?.getAttribute('src')).toBe(
      'https://storage.moelian.longlian.online/Cover/b.webp!cover_md',
    );
    expect(host.querySelector('.book-cover-main--error')).toBeNull();
  });

  it('非 homepage 3D 模式按 naturalWidth/naturalHeight 计算宽度并触发 imageLoad', () => {
    const { host, emittedWidths } = mountBook({
      homepage: false,
      height: 400,
      spineWidth: 50,
    });
    const img = host.querySelector('img');
    if (!img) throw new Error('缺少封面 img');

    Object.defineProperty(img, 'naturalWidth', { value: 600, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 800, configurable: true });
    img.dispatchEvent(new Event('load'));

    // totalWidth = (600 / 800) * 400 = 300; newWidth = 300 - 50 = 250
    expect(emittedWidths).toEqual([250]);
  });

  it('水合前已命中缓存的图片在挂载后立即同步尺寸并解除 aria-busy', async () => {
    defaultImageComplete = true;
    defaultNaturalWidth = 600;
    defaultNaturalHeight = 800;

    const { host, emittedWidths } = mountBook({
      homepage: false,
      height: 400,
      spineWidth: 50,
    });
    await nextTick();

    expect(emittedWidths).toEqual([250]);
    expect(host.querySelector('.book-cover-main')?.getAttribute('aria-busy')).toBe('false');
  });

  it('水合前已裂图的封面在挂载后自动回退 error-default.webp', async () => {
    defaultImageComplete = true;
    defaultNaturalWidth = 0;

    const { host } = mountBook({ homepage: true, eager: true });
    await nextTick();

    expect(host.querySelector('img')?.getAttribute('src')).toContain('error-default.webp');
    expect(host.querySelector('.book-cover-main--error')).not.toBeNull();
  });
});
